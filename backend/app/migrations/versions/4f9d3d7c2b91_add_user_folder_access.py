# script.py.mako

"""add_user_folder_access

Revision ID: 4f9d3d7c2b91
Revises: 8dd15a2042ce
Create Date: 2026-01-26 16:00:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = '4f9d3d7c2b91'
down_revision = '8dd15a2042ce'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'user_folder_access',
        sa.Column('user_id', sa.Integer(), nullable=False),
        sa.Column('folder_id', sa.String(), nullable=False),
        sa.Column('can_read', sa.Boolean(), nullable=False, server_default=sa.text('true')),
        sa.Column('can_write', sa.Boolean(), nullable=False, server_default=sa.text('false')),
        sa.ForeignKeyConstraint(['folder_id'], ['folders.id'], ),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ),
        sa.PrimaryKeyConstraint('user_id', 'folder_id')
    )


def downgrade() -> None:
    op.drop_table('user_folder_access')
