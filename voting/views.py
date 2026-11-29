import logging
import uuid

from django.db import IntegrityError, transaction
from django.db.models import Count
from django.http import JsonResponse
from django.shortcuts import render
from django.views.decorators.http import require_GET, require_POST

from .models import Contestant, Vote, VotingSettings

logger = logging.getLogger("tickets")

# One vote per browser: a random id in a long-lived cookie (plus a
# localStorage flag on the page). Not bullet-proof — a private window
# gets a new id — but there's no login and anyone may vote.
COOKIE = "gc_voter"
COOKIE_AGE = 60 * 60 * 24 * 365


def _voter_id(request):
    value = request.COOKIES.get(COOKIE, "")
    try:
        return str(uuid.UUID(value))
    except ValueError:
        return None


def _with_cookie(response, voter):
    response.set_cookie(COOKIE, voter, max_age=COOKIE_AGE, httponly=True, samesite="Lax", secure=False)
    return response


def _state():
    settings = VotingSettings.load()
    contestants = list(
        Contestant.objects.filter(is_active=True).annotate(n=Count("votes")).order_by("order", "id")
    )
    total = sum(c.n for c in contestants)
    return settings, contestants, total


def home(request):
    settings, contestants, total = _state()
    voter = _voter_id(request)
    mine = Vote.objects.filter(voter=voter).values_list("contestant_id", flat=True).first() if voter else None
    response = render(
        request,
        "voting/home.html",
        {"voting": settings, "contestants": contestants, "total": total, "status": settings.status(), "mine": mine},
    )
    return _with_cookie(response, voter or str(uuid.uuid4()))


@require_GET
def state(request):
    settings, contestants, total = _state()
    data = {
        "status": settings.status(),
        "seconds_left": settings.seconds_left(),
        "show_counts": settings.show_counts,
        "total": total,
        "contestants": [
            {"id": c.id, "votes": c.n if settings.show_counts else None} for c in contestants
        ],
    }
    resp = JsonResponse(data)
    resp["Cache-Control"] = "no-store"
    return resp


def _fail(reason, message, status=200):
    return JsonResponse({"ok": False, "reason": reason, "message": message}, status=status)


def _client_ip(request):
    fwd = request.META.get("HTTP_X_FORWARDED_FOR", "")
    return (fwd.split(",")[0].strip() if fwd else request.META.get("REMOTE_ADDR")) or None


@require_POST
def cast(request):
    try:
        contestant_id = int(request.POST.get("contestant", ""))
    except ValueError:
        return _fail("bad", "Неверный запрос", 400)

    settings = VotingSettings.load()
    if settings.status() != "open":
        return _fail("closed", "Голосование сейчас закрыто")

    contestant = Contestant.objects.filter(pk=contestant_id, is_active=True).first()
    if not contestant:
        return _fail("bad", "Участница не найдена")

    voter = _voter_id(request)
    if not voter:
        # cookies blocked, or the page was opened before the cookie was set
        return _fail("no_cookie", "Обновите страницу и попробуйте ещё раз")

    existing = Vote.objects.select_related("contestant").filter(voter=voter).first()
    if existing:
        return _fail("used", f"Вы уже проголосовали — за {existing.contestant.name}")

    ip = _client_ip(request)
    try:
        with transaction.atomic():
            Vote.objects.create(voter=voter, contestant=contestant, ip=ip)
    except IntegrityError:
        return _fail("used", "Вы уже проголосовали")
    except ValueError:  # malformed IP header
        Vote.objects.create(voter=voter, contestant=contestant)

    logger.info("Vote: %s -> %s", ip, contestant.name)
    return JsonResponse({"ok": True, "message": f"Ваш голос за {contestant.name} принят!", "contestant": contestant.id})
