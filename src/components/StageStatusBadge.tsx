import React from 'react';
import { getDisplayApprovalStatus } from '../core/studioEngine';
import type { ApprovalStatus, SceneRecord, StageDisplayStatus } from '../core/types';

interface StageStatusBadgeProps {
  status?: ApprovalStatus | SceneRecord['approval_status'] | null;
  hasContent?: boolean;
}

const STYLE_MAP: Record<StageDisplayStatus, string> = {
  'Not Started': 'bg-[#130C08] text-[#8E8E98] border-white/[0.1]',
  Generated: 'bg-[#19150C] text-[#E6C775] border-[#C9A24D]/40',
  'Under Review': 'bg-[#17130B] text-[#FDE68A] border-[#F59E0B]/40',
  'Revision Requested': 'bg-[#1A1014] text-[#FCA5A5] border-[#EF4444]/40',
  Approved: 'bg-[#0F1812] text-[#4ADE80] border-[#4ADE80]/35',
};

export const StageStatusBadge: React.FC<StageStatusBadgeProps> = ({
  status,
  hasContent = true,
}) => {
  const display = getDisplayApprovalStatus(status, hasContent);
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span
        className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded border ${STYLE_MAP[display]}`}
      >
        {display}
      </span>
    </span>
  );
};
