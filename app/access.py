"""Tariffs: who gets how many разборов.

Free: a few разборов a month, plus the shtab, tasks and reminders (those cost us nothing).
Paid (1 500 ₽ a person): the full monthly allowance; extra packs on top.
A shtab's subscription covers as many members as it paid seats for, in the order they joined;
the rest of the members stay on the free plan until the next payment counts them.

Every разбор has a hard model budget (mentor.py checks it before each call), so the worst
case per person is allowance × budget — see docs/economics.md.
"""
from __future__ import annotations

import datetime as dt

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from .config import get_settings
from .models import Member, Situation, Subscription, User, now

FREE, PRO = "free", "pro"
NAMES = {FREE: "Бесплатный", PRO: "Полный"}


def _active(sub: Subscription | None) -> bool:
    return bool(sub and sub.status == "active" and sub.paid_until and sub.paid_until > now())


def _covered_by_shtab(db: Session, user: User) -> bool:
    for member in db.scalars(select(Member).where(Member.user_id == user.id)).all():
        sub = db.scalars(select(Subscription).where(Subscription.shtab_id == member.shtab_id)
                         .where(Subscription.status == "active", Subscription.paid_until > now())
                         .order_by(Subscription.paid_until.desc(), Subscription.id.desc())).first()
        if not _active(sub):
            continue
        order = db.scalars(select(Member.user_id).where(Member.shtab_id == member.shtab_id)
                           .order_by(Member.joined_at, Member.id)).all()
        if user.id in order[: sub.seats]:
            return True
    return False


def lifetime(user: User) -> bool:
    """The full plan for good: the owners and the people they named (LIFETIME_EMAILS)."""
    return (user.email or "").lower() in get_settings().lifetime


def tier(db: Session, user: User) -> str:
    if get_settings().free_beta or lifetime(user):
        return PRO
    own = db.scalars(select(Subscription).where(Subscription.payer_id == user.id, Subscription.shtab_id.is_(None))
                     .where(Subscription.status == "active", Subscription.paid_until > now())
                     .order_by(Subscription.paid_until.desc(), Subscription.id.desc())).first()
    if _active(own) or _covered_by_shtab(db, user):
        return PRO
    return FREE


def allowance(db: Session, user: User) -> int:
    s = get_settings()
    return s.monthly_plan_limit if tier(db, user) == PRO else s.free_plans_per_month


def used_this_month(db: Session, user: User) -> int:
    start = now().replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    return db.scalar(select(func.count(Situation.id)).where(Situation.user_id == user.id,
                                                            Situation.created_at >= start)) or 0


def can_start(db: Session, user: User) -> bool:
    return used_this_month(db, user) < allowance(db, user) or (user.extra_plans or 0) > 0


def consume(db: Session, user: User) -> None:
    """Call right before a new разбор is created: past the monthly allowance it spends a bought one."""
    if used_this_month(db, user) >= allowance(db, user):
        db.execute(update(User).where(User.id == user.id, User.extra_plans > 0)
                   .values(extra_plans=User.extra_plans - 1))


def summary(db: Session, user: User) -> dict:
    t = tier(db, user)
    return {"tier": t, "tier_name": NAMES[t], "lifetime": lifetime(user), "used": used_this_month(db, user),
            "allowance": allowance(db, user), "extra": user.extra_plans or 0}


GIFT_AFTER, GIFT_PLANS = 2, 5   # after the second разбор a free user gets five more, once
GIFT_UNTIL = dt.datetime(2026, 12, 15, 21, 0)   # the offer runs through 15 December 2026, Moscow time (UTC here)


def started(db: Session, user: User) -> int:
    return db.scalar(select(func.count(Situation.id)).where(Situation.user_id == user.id)) or 0


def grant_gift(db: Session, user: User) -> None:
    """Two разборов or more on the free plan, while the offer runs: five more, once — also when none are left."""
    if user.gift_at is None and now() < GIFT_UNTIL and tier(db, user) == FREE and started(db, user) >= GIFT_AFTER:
        user.extra_plans = (user.extra_plans or 0) + GIFT_PLANS
        user.gift_at = now()
        db.commit()


def gift(db: Session, user: User, show: bool = True) -> bool:
    """Grant the gift if it is due, and say whether to show it now: once, on a calm screen
    (the start page or a ready plan), not in the middle of the mentor's questions."""
    grant_gift(db, user)
    if show and user.gift_at and not user.gift_seen_at:
        user.gift_seen_at = now()
        db.commit()
        return True
    return False
