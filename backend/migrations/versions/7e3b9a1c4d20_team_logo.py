"""team logo

Revision ID: 7e3b9a1c4d20
Revises: e6f7a8b9c0d1
Create Date: 2026-12-04 10:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "7e3b9a1c4d20"
down_revision: str | Sequence[str] | None = "e6f7a8b9c0d1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("teams", sa.Column("logo", sa.String(length=32), nullable=True))


def downgrade() -> None:
    op.drop_column("teams", "logo")
