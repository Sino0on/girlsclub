from django.contrib import admin
from django.db.models import Count
from django.shortcuts import redirect
from django.urls import reverse
from django.utils import timezone
from django.utils.html import format_html

from .models import Contestant, Vote, VotingSettings


@admin.register(Contestant)
class ContestantAdmin(admin.ModelAdmin):
    list_display = ("thumb", "name", "order", "is_active", "votes_count")
    list_display_links = ("thumb", "name")
    list_editable = ("order", "is_active")

    def get_queryset(self, request):
        return super().get_queryset(request).annotate(_votes=Count("votes"))

    @admin.display(description="Голосов", ordering="_votes")
    def votes_count(self, obj):
        return obj._votes

    @admin.display(description="Фото")
    def thumb(self, obj):
        if obj.photo:
            return format_html('<img src="{}" style="height:48px;width:48px;object-fit:cover;border-radius:50%">', obj.photo.url)
        return "—"


@admin.register(VotingSettings)
class VotingSettingsAdmin(admin.ModelAdmin):
    fieldsets = (
        ("Запуск", {"fields": ("status_display", "is_open", "duration_minutes", "results_link")}),
        ("Страница", {"fields": ("title", "subtitle", "show_counts")}),
        ("Кто может голосовать", {"fields": ("tickets_since", "require_check_in")}),
    )
    readonly_fields = ("status_display", "results_link")

    @admin.display(description="Сейчас")
    def status_display(self, obj):
        status = obj.status()
        if status == "open":
            left = obj.seconds_left()
            tail = f" — осталось {left // 60}:{left % 60:02d}" if left is not None else ""
            return format_html('<b style="color:#1a7f37">● Идёт{}</b>', tail)
        if status == "closed":
            return format_html("<b>Закрыто</b> (открывалось в {})", f"{timezone.localtime(obj.opened_at):%H:%M}")
        return "Ещё не запускалось"

    @admin.display(description="Страница голосования")
    def results_link(self, obj):
        url = reverse("voting:home")
        return format_html('<a href="{}" target="_blank">{}</a>', url, url)

    def has_add_permission(self, request):
        return False

    def has_delete_permission(self, request, obj=None):
        return False

    def changelist_view(self, request, extra_context=None):
        obj = VotingSettings.load()
        return redirect(reverse("admin:voting_votingsettings_change", args=[obj.pk]))


@admin.register(Vote)
class VoteAdmin(admin.ModelAdmin):
    list_display = ("created_at", "contestant", "ticket", "buyer")
    list_filter = ("contestant",)
    list_select_related = ("contestant", "ticket__order")
    readonly_fields = ("ticket", "contestant", "created_at")

    @admin.display(description="Покупатель")
    def buyer(self, obj):
        return obj.ticket.order.full_name

    def has_add_permission(self, request):
        return False
