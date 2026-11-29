from django.urls import path

from . import views

app_name = "voting"

urlpatterns = [
    path("", views.home, name="home"),
    path("api/state/", views.state, name="state"),
    path("api/cast/", views.cast, name="cast"),
]
