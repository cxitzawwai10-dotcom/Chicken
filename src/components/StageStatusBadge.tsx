import React from 'react';
import { getDisplayApprovalStatus } from '../core/studioEngine';
import type { ApprovalStatus, SceneRecord, StageDisplayStatus } from '../core/types';

interface StageStatusBadgeProps {
  status?: ApprovalStatus | SceneRecord['approval_status'] | null;
  hasContent?: boolean;
  showDemoTag?: boolean;
  sourceTag?: string;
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
  showDemoTag = false,
  sourceTag = 'DEMO / MOCK DATA',
}) => {
  const display = getDisplayApprovalStatus(status, hasContent);
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span
        className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded border ${STYLE_MAP[display]}`}
      >
        {display}
      </span>
      {showDemoTag && (
        <span className="inline-flex items-center px-2 py-0.5 text-[10px] font-mono font-semibold rounded bg-[#291A12] text-[#E6C775] border border-[#C9A24D]/35">
          {sourceTag}
        </span>
      )}
    </span>
  );
};
