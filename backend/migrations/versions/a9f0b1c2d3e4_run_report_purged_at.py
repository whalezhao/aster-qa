"""runs.report_purged_at：标记报告已被旧保留策略清理

Revision ID: a9f0b1c2d3e4
Revises: d9e0f1a2b3c4
Create Date: 2026-12-14 18:40:00
"""

import sqlalchemy as sa
from alembic import op

revision = "a9f0b1c2d3e4"
down_revision = "d9e0f1a2b3c4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "runs",
        sa.Column("report_purged_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("runs", "report_purged_at")
