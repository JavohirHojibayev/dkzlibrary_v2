# script.py.mako

"""add_public_shares_table

Revision ID: 8dd15a2042ce
Revises: cc255fa2acc2
Create Date: 2026-01-06 10:40:21.596273

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = '8dd15a2042ce'
down_revision = 'cc255fa2acc2'
branch_labels = None
depends_on = None

def upgrade() -> None:
    op.create_table(
        'public_shares',
        sa.Column('id', sa.String(), nullable=False),
        sa.Column('file_id', sa.String(), nullable=False),
        sa.Column('token', sa.String(), nullable=False),
        sa.Column('created_at', sa.DateTime(), nullable=True),
        sa.Column('expires_at', sa.DateTime(), nullable=False),
        sa.Column('revoked_at', sa.DateTime(), nullable=True),
        sa.Column('created_by', sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(['created_by'], ['users.id'], ),
        sa.ForeignKeyConstraint(['file_id'], ['files.id'], ),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_public_shares_token'), 'public_shares', ['token'], unique=True)


def downgrade() -> None:
    op.drop_index(op.f('ix_public_shares_token'), table_name='public_shares')
    op.drop_table('public_shares')
