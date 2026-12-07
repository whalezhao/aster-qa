"""zentao integration

Revision ID: 8f1a2b3c4d5e
Revises: 7e3b9a1c4d20
Create Date: 2026-12-07 11:30:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "8f1a2b3c4d5e"
down_revision: str | Sequence[str] | None = "7e3b9a1c4d20"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "zentao_integrations",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "project_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("base_url", sa.String(length=255), nullable=False, server_default=""),
        sa.Column("account", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("password_enc", sa.Text(), nullable=True),
        sa.Column("product_id", sa.String(length=32), nullable=True),
        sa.Column("last_sync_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.UniqueConstraint("project_id", name="uq_zentao_integrations_project"),
    )

    op.create_table(
        "external_links",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "project_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("provider", sa.String(length=16), nullable=False),
        sa.Column("external_type", sa.String(length=16), nullable=False),
        sa.Column("external_id", sa.String(length=64), nullable=False),
        sa.Column("local_type", sa.String(length=16), nullable=False),
        sa.Column("local_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "ai_processed", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.UniqueConstraint(
            "project_id",
            "provider",
            "external_type",
            "external_id",
            name="uq_external_links_external",
        ),
    )
    op.create_index(
        "ix_external_links_local", "external_links", ["local_type", "local_id"]
    )

    op.create_table(
        "zentao_ai_jobs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "project_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("product_id", sa.String(length=32), nullable=False),
        sa.Column("module_ids", postgresql.JSONB(), nullable=False),
        sa.Column("external_ids", postgresql.JSONB(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="queued"),
        sa.Column("total", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("converted", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("failed", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column(
            "created_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status IN ('queued','running','completed','failed','cancelled')",
            name="ck_zentao_ai_jobs_status",
        ),
    )
    op.create_index(
        "ix_zentao_ai_jobs_status", "zentao_ai_jobs", ["status"]
    )
    op.create_index(
        "ix_zentao_ai_jobs_project", "zentao_ai_jobs", ["project_id"]
    )


def downgrade() -> None:
    op.drop_index("ix_zentao_ai_jobs_project", table_name="zentao_ai_jobs")
    op.drop_index("ix_zentao_ai_jobs_status", table_name="zentao_ai_jobs")
    op.drop_table("zentao_ai_jobs")
    op.drop_index("ix_external_links_local", table_name="external_links")
    op.drop_table("external_links")
    op.drop_table("zentao_integrations")