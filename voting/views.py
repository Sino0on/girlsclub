import json
import logging

from django.db import IntegrityError, transaction
from django.db.models import Count
from django.http import JsonResponse
from django.shortcuts import render
from django.views.decorators.http import require_GET, require_POST

from tickets.models import Ticket

from .models import Contestant, Vote, VotingSettings

logger = logging.getLogger("tickets")


def _state():
    settings = VotingSettings.load()
    contestants = list(
        Contestant.objects.filter(is_active=True).annotate(n=Count("votes")).order_by("order", "id")
    )
    total = sum(c.n for c in contestants)
    return settings, contestants, total


def home(request):
    settings, contestants, total = _state()
    return render(
        request,
        "voting/home.html",
        {"voting": settings, "contestants": contestants, "total": total, "status": settings.status()},
    )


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


@require_POST
def cast(request):
    try:
        body = json.loads(request.body or "{}")
        token = str(body.get("token", "")).strip()
        contestant_id = int(body.get("contestant"))
    except (ValueError, TypeError):
        return _fail("bad", "Неверный запрос", 400)

    settings = VotingSettings.load()
    if settings.status() != "open":
        return _fail("closed", "Голосование сейчас закрыто")

    contestant = Contestant.objects.filter(pk=contestant_id, is_active=True).first()
    if not contestant:
        return _fail("bad", "Участница не найдена")

    try:
        ticket = Ticket.objects.select_related("order").filter(qr_token=token).first()
    except Exception:  # malformed UUID
        ticket = None
    if not ticket:
        return _fail("not_found", "Этот QR-код не похож на билет Girls Club")

    order = ticket.order
    if not order.is_valid_ticket or order.created_at < settings.tickets_since_dt():
        return _fail("invalid", "Этот билет не подходит для голосования")
    if settings.require_check_in and not ticket.is_checked_in:
        return _fail("not_checked_in", "Голосовать можно билетом, который прошёл вход")

    existing = Vote.objects.select_related("contestant").filter(ticket=ticket).first()
    if existing:
        return _fail("used", f"С этого билета уже проголосовали — за {existing.contestant.name}")

    try:
        with transaction.atomic():
            Vote.objects.create(ticket=ticket, contestant=contestant)
    except IntegrityError:
        return _fail("used", "С этого билета уже проголосовали")

    logger.info("Vote: ticket %s -> %s", ticket.pk, contestant.name)
    return JsonResponse({"ok": True, "message": f"Ваш голос за {contestant.name} принят!", "contestant": contestant.id})
