"""Add tenant BYOK LLM configuration and real-time token usage metering tables."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision = "0012_byok_and_usage"
down_revision = "0011_conversation_workbench"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "tenant_llm_configs",
        sa.Column("tenant_id", UUID(), sa.ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("provider", sa.String(32), nullable=False, server_default="deepseek"),
        sa.Column("base_url", sa.Text(), nullable=True),
        sa.Column("api_key_encrypted", sa.Text(), nullable=True),
        sa.Column("api_key_hint", sa.String(32), nullable=True),
        sa.Column("model_name", sa.String(120), nullable=True),
        sa.Column("writer_provider", sa.String(32), nullable=True),
        sa.Column("writer_base_url", sa.Text(), nullable=True),
        sa.Column("writer_api_key_encrypted", sa.Text(), nullable=True),
        sa.Column("writer_api_key_hint", sa.String(32), nullable=True),
        sa.Column("writer_model_name", sa.String(120), nullable=True),
        sa.Column("writer_temperature", sa.String(16), nullable=True),
        sa.Column("pricing", JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        if_not_exists=True,
    )
    op.create_table(
        "llm_usage_records",
        sa.Column("id", UUID(), primary_key=True),
        sa.Column("tenant_id", UUID(), sa.ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False),
        sa.Column("novel_id", UUID(), nullable=True),
        sa.Column("action", sa.String(32), nullable=False),
        sa.Column("provider", sa.String(32), nullable=False),
        sa.Column("model", sa.String(120), nullable=False),
        sa.Column("source", sa.String(16), nullable=False, server_default="platform"),
        sa.Column("prompt_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("completion_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("cached_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("total_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("estimated", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("elapsed_ms", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("status", sa.String(16), nullable=False, server_default="ok"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        if_not_exists=True,
    )
    op.create_index("ix_llm_usage_tenant_created", "llm_usage_records", ["tenant_id", "created_at"], if_not_exists=True)
    op.create_index("ix_llm_usage_novel_created", "llm_usage_records", ["tenant_id", "novel_id", "created_at"], if_not_exists=True)


def downgrade():
    op.drop_table("llm_usage_records")
    op.drop_table("tenant_llm_configs")
