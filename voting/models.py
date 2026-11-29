from datetime import date, datetime, timedelta

from django.db import models
from django.utils import timezone

from tickets.models import Ticket


class Contestant(models.Model):
    name = models.CharField("Имя", max_length=120)
    photo = models.ImageField("Фото", upload_to="contestants/", blank=True, null=True)
    description = models.CharField("Подпись", max_length=200, blank=True, help_text="Необязательно, одна строка под именем")
    order = models.PositiveSmallIntegerField("Порядок", default=0)
    is_active = models.BooleanField("Показывать", default=True)

    class Meta:
        verbose_name = "Участница"
        verbose_name_plural = "Участницы"
        ordering = ["order", "id"]

    def __str__(self):
        return self.name


class VotingSettings(models.Model):
    """Singleton. The admin flips `is_open` on when the vote starts; it
    closes by itself `duration_minutes` later (0 = until switched off)."""

    is_open = models.BooleanField(
        "Голосование открыто",
        default=False,
        help_text="Включите — голосование стартует сразу и само закроется через указанное время. "
        "Чтобы запустить заново, выключите, сохраните и включите снова.",
    )
    duration_minutes = models.PositiveSmallIntegerField(
        "Длительность, минут", default=5, help_text="0 — без ограничения, пока не выключите"
    )
    opened_at = models.DateTimeField("Открыто в", blank=True, null=True, editable=False)
    title = models.CharField("Заголовок", max_length=120, default="Королева вечера")
    subtitle = models.CharField(
        "Подзаголовок", max_length=200, blank=True, default="Выберите одну участницу. Один билет — один голос."
    )
    tickets_since = models.DateField(
        "Билеты, купленные с",
        default=date(2026, 11, 1),
        help_text="Билеты старых мероприятий (до этой даты) голосовать не могут",
    )
    require_check_in = models.BooleanField(
        "Только отсканированные на входе",
        default=False,
        help_text="Голосовать могут только билеты, которые уже прошли сканер на входе",
    )
    show_counts = models.BooleanField("Показывать количество голосов", default=True)

    class Meta:
        verbose_name = "Настройки голосования"
        verbose_name_plural = "Настройки голосования"

    def __str__(self):
        return "Настройки голосования"

    @classmethod
    def load(cls):
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj

    def save(self, *args, **kwargs):
        self.pk = 1
        was_open = VotingSettings.objects.filter(pk=1, is_open=True).exists()
        if self.is_open and not was_open:
            self.opened_at = timezone.now()
        super().save(*args, **kwargs)

    @property
    def closes_at(self):
        if not (self.is_open and self.opened_at and self.duration_minutes):
            return None
        return self.opened_at + timedelta(minutes=self.duration_minutes)

    def status(self, now=None):
        """'waiting' (never opened), 'open' or 'closed'."""
        now = now or timezone.now()
        if self.is_open:
            closes = self.closes_at
            return "open" if closes is None or now < closes else "closed"
        return "closed" if self.opened_at else "waiting"

    def seconds_left(self, now=None):
        closes = self.closes_at
        if closes is None or self.status(now) != "open":
            return None
        return max(0, int((closes - (now or timezone.now())).total_seconds()))

    def tickets_since_dt(self):
        return timezone.make_aware(datetime.combine(self.tickets_since, datetime.min.time()))


class Vote(models.Model):
    # Anyone can vote now; one vote per browser, identified by a long-lived
    # random cookie. `ticket` is kept for votes cast the old QR way.
    voter = models.CharField("Голосующий (cookie)", max_length=64, unique=True, null=True, blank=True)
    ip = models.GenericIPAddressField("IP", null=True, blank=True)
    ticket = models.OneToOneField(
        Ticket, on_delete=models.CASCADE, related_name="vote", verbose_name="Билет", null=True, blank=True
    )
    contestant = models.ForeignKey(Contestant, on_delete=models.CASCADE, related_name="votes", verbose_name="Участница")
    created_at = models.DateTimeField("Когда", auto_now_add=True)

    class Meta:
        verbose_name = "Голос"
        verbose_name_plural = "Голоса"
        ordering = ["-created_at"]

    def __str__(self):
        return f"Голос за {self.contestant}"
