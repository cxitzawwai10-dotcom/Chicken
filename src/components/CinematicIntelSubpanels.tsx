import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookMarked,
  Box,
  CheckCircle2,
  Compass,
  DoorOpen,
  Film,
  Layers,
  MapPin,
  Save,
  ShieldAlert,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  buildCinematicIntelligenceFromProject,
  validateCinematicContinuity,
} from '../core/cinematicIntelligence';
import { StudioSelect } from './ui/StudioPrimitives';
import type {
  CinematicIntelligenceData,
  NovelProject,
  PropStateValue,
} from '../core/types';

export const StoryBibleReviewTab: React.FC<{ project: NovelProject }> = ({ project }) => {
  const { story_bible, world, characters } = project;
  const locations = world.locations || [];
  const worldRules = world.rules || [];
  const continuityRules = story_bible.continuity_rules || [];

  return (
    <div
      data-testid="full-review-story-bible-tab"
      className="flex-1 min-h-0 overflow-y-auto space-y-4"
    >
      <div className="rounded-xl bg-[#130C08] border border-white/[0.08] p-4 space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#E6C775]">
          <BookMarked className="w-4 h-4" />
          <span>World Rules &amp; Story Premise</span>
        </div>
        <p className="text-sm text-[#F4F4F5] leading-relaxed">
          {story_bible.premise || 'Story premise pending.'}
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-[#D4D4D8] pt-2.5 border-t border-white/[0.07]">
          <p>
            <strong className="text-[#C9A24D]">Era &amp; Geography:</strong>{' '}
            {world.era_and_geography || story_bible.world_setting || 'Unspecified'}
          </p>
          <p>
            <strong className="text-[#C9A24D]">Tone:</strong>{' '}
            {story_bible.tone || 'Cinematic Drama'}
          </p>
          <p className="sm:col-span-2">
            <strong className="text-[#C9A24D]">Core Conflict:</strong>{' '}
            {story_bible.central_conflict || 'Pending'}
          </p>
        </div>
        {(worldRules.length > 0 || continuityRules.length > 0) && (
          <ul className="space-y-1.5 pt-2.5 border-t border-white/[0.07] text-xs text-[#A1A1AA]">
            {worldRules.map((rule) => (
              <li key={rule.rule_id}>
                • <strong className="text-[#D4D4D8]">{rule.title}:</strong> {rule.description}
              </li>
            ))}
            {continuityRules.map((rule, idx) => (
              <li key={`cont-${idx}`}>• {rule}</li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-xl bg-[#130C08] border border-white/[0.08] p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#E6C775]">
          <Users className="w-4 h-4" />
          <span>Characters &amp; Visual Profiles ({characters.length})</span>
        </div>
        {characters.length === 0 ? (
          <p className="text-xs text-[#8E8E98]">No character profiles created yet.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {characters.map((ch) => {
              const relSummary = ch.current_state.relationships
                .map((r) => `${r.target_character_name} (${r.relation_type})`)
                .join(', ');
              return (
                <div
                  key={ch.character_id}
                  className="p-3 rounded-lg bg-[#1C120D] border border-white/[0.07] space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[#F4F4F5] truncate">
                      {ch.character_name}
                    </p>
                    <span className="text-xs font-mono text-[#C9A24D] shrink-0">
                      {ch.identity.role}
                    </span>
                  </div>
                  <p className="text-xs text-[#A1A1AA] line-clamp-2 leading-relaxed">
                    {ch.identity.appearance || ch.current_state.clothing}
                  </p>
                  <p className="text-xs text-[#93C5FD] truncate">
                    Attire: {ch.current_state.clothing || 'Standard story attire'}
                  </p>
                  {relSummary && (
                    <p className="text-xs text-[#8E8E98] truncate">
                      Relations: {relSummary}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="rounded-xl bg-[#130C08] border border-white/[0.08] p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#E6C775]">
          <MapPin className="w-4 h-4" />
          <span>World Locations ({locations.length})</span>
        </div>
        {locations.length === 0 ? (
          <p className="text-xs text-[#8E8E98]">No location profiles created yet.</p>
        ) : (
          <div className="space-y-2">
            {locations.map((loc) => (
              <div
                key={loc.location_id}
                className="p-3 rounded-lg bg-[#1C120D] border border-white/[0.07] text-xs space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#F4F4F5]">{loc.name}</span>
                  <span className="text-xs font-mono text-[#C9A24D]">{loc.atmosphere}</span>
                </div>
                <p className="text-xs text-[#A1A1AA] leading-relaxed">{loc.visual_details}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

interface CinematicIntelReviewTabProps {
  project: NovelProject;
  isBusy: boolean;
  onSaveCinematicIntelligence?: (
    data: CinematicIntelligenceData,
    reason?: string
  ) => Promise<boolean>;
  onDirtyChange?: (dirty: boolean) => void;
}

export const CinematicIntelReviewTab: React.FC<CinematicIntelReviewTabProps> = ({
  project,
  isBusy,
  onSaveCinematicIntelligence,
  onDirtyChange,
}) => {
  const initialData = React.useMemo(
    () =>
      project.cinematic_intelligence &&
      (project.cinematic_intelligence.environments.length > 0 ||
        project.cinematic_intelligence.action_beats.length > 0 ||
        project.cinematic_intelligence.initial_character_states.length > 0)
        ? project.cinematic_intelligence
        : buildCinematicIntelligenceFromProject(project),
    [project]
  );

  const [draft, setDraft] = useState<CinematicIntelligenceData>(initialData);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    setDraft(initialData);
  }, [initialData]);

  const isDirty = JSON.stringify(draft) !== JSON.stringify(initialData);

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);

  const handleSave = async () => {
    if (!onSaveCinematicIntelligence) return;
    const findings = validateCinematicContinuity(draft);
    const updated: CinematicIntelligenceData = {
      ...draft,
      continuity_findings: findings,
      unresolved_ambiguities_count: findings.filter(
        (f) => f.requires_user_review && !f.resolved
      ).length,
      updated_at: new Date().toISOString(),
    };
    const ok = await onSaveCinematicIntelligence(
      updated,
      'Author updated Cinematic Intelligence state during Full Novel Review'
    );
    if (ok) {
      setSavedNotice('Cinematic Intelligence saved.');
      setTimeout(() => setSavedNotice(null), 2500);
    }
  };

  const propStates: PropStateValue[] = [
    'in_environment',
    'placed',
    'held',
    'moved',
    'opened',
    'closed',
    'consumed',
    'removed',
  ];

  return (
    <div
      data-testid="full-review-cinematic-intel-tab"
      className="flex-1 min-h-0 overflow-y-auto space-y-4 pb-2"
    >
      {/* Top Save & Summary Bar */}
      <div className="rounded-xl bg-[#130C08] border border-white/[0.08] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[#D4D4D8] tabular-nums">
          <span className="text-[#E6C775] font-semibold">
            {draft.environments.length} Envs
          </span>
          <span className="text-white/25">·</span>
          <span>{draft.initial_character_states.length} Chars</span>
          <span className="text-white/25">·</span>
          <span>{draft.props.length} Props</span>
          <span className="text-white/25">·</span>
          <span>{draft.action_beats.length} Atomic Beats</span>
          <span className="text-white/25">·</span>
          <span
            className={
              draft.continuity_findings.some((f) => !f.resolved)
                ? 'text-[#F59E0B]'
                : 'text-[#4ADE80]'
            }
          >
            {draft.continuity_findings.filter((f) => !f.resolved).length} Open Findings
          </span>
        </div>

        <div className="flex items-center gap-2">
          {savedNotice && <span className="text-xs text-[#4ADE80]">{savedNotice}</span>}
          {onSaveCinematicIntelligence && (
            <button
              type="button"
              data-testid="save-cinematic-intel-btn"
              onClick={() => void handleSave()}
              disabled={isBusy}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#C9A24D] hover:bg-[#D8B45E] text-[#130C08] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Cinematic Intel</span>
            </button>
          )}
        </div>
      </div>

      {/* Module A: Environment & Set Dressing */}
      <div className="rounded-xl bg-[#130C08] border border-white/[0.08] p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#E6C775]">
          <Layers className="w-4 h-4" />
          <span>A. Environments &amp; Set Dressing ({draft.environments.length})</span>
        </div>
        {draft.environments.map((env, idx) => (
          <div
            key={env.environment_id}
            className="p-3 rounded-lg bg-[#1C120D] border border-white/[0.07] space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#F4F4F5]">{env.name}</span>
              <span className="text-xs font-mono text-[#C9A24D]">{env.environment_id}</span>
            </div>
            <p className="text-xs text-[#A1A1AA]">{env.room_layout}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs text-[#A1A1AA] mb-1">
                  Lighting Conditions
                </label>
                <input
                  type="text"
                  value={env.lighting_conditions}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDraft((prev) => ({
                      ...prev,
                      environments: prev.environments.map((item, i) =>
                        i === idx ? { ...item, lighting_conditions: val } : item
                      ),
                    }));
                  }}
                  className="w-full min-h-[38px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-1.5 text-xs text-[#F4F4F5] outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-[#A1A1AA] mb-1">
                  Must-Remain-Present Objects (comma-separated)
                </label>
                <input
                  type="text"
                  value={env.must_remain_present_objects.join(', ')}
                  onChange={(e) => {
                    const objs = e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean);
                    setDraft((prev) => ({
                      ...prev,
                      environments: prev.environments.map((item, i) =>
                        i === idx ? { ...item, must_remain_present_objects: objs } : item
                      ),
                    }));
                  }}
                  className="w-full min-h-[38px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-1.5 text-xs text-[#F4F4F5] outline-none"
                />
              </div>
            </div>
            {Object.keys(env.door_states).length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                <DoorOpen className="w-3.5 h-3.5 text-[#C9A24D]" />
                {Object.entries(env.door_states).map(([doorId, doorState]) => (
                  <button
                    key={doorId}
                    type="button"
                    onClick={() => {
                      const nextState =
                        doorState === 'closed'
                          ? 'open'
                          : doorState === 'open'
                          ? 'locked'
                          : 'closed';
                      setDraft((prev) => ({
                        ...prev,
                        environments: prev.environments.map((item, i) =>
                          i === idx
                            ? {
                                ...item,
                                door_states: { ...item.door_states, [doorId]: nextState },
                              }
                            : item
                        ),
                      }));
                    }}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#291A12] border border-[#C9A24D]/35 font-mono text-xs text-[#E6C775]"
                  >
                    {doorId}: {doorState}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Module B: Initial Character Visual States */}
      <div className="rounded-xl bg-[#130C08] border border-white/[0.08] p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#E6C775]">
          <UserCheck className="w-4 h-4" />
          <span>B. Character Visual States ({draft.initial_character_states.length})</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {draft.initial_character_states.map((st, idx) => (
            <div
              key={st.state_id}
              className="p-3 rounded-lg bg-[#1C120D] border border-white/[0.07] space-y-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#F4F4F5]">{st.character_name}</span>
                <span className="font-mono text-[#C9A24D]">{st.pose}</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs text-[#8E8E98] mb-0.5">Pose</label>
                  <input
                    type="text"
                    value={st.pose}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDraft((prev) => ({
                        ...prev,
                        initial_character_states: prev.initial_character_states.map((c, i) =>
                          i === idx ? { ...c, pose: val } : c
                        ),
                      }));
                    }}
                    className="w-full min-h-[36px] rounded-lg bg-[#130C08] border border-white/[0.1] px-2.5 py-1 text-xs text-[#F4F4F5] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#8E8E98] mb-0.5">Position</label>
                  <input
                    type="text"
                    value={st.position}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDraft((prev) => ({
                        ...prev,
                        initial_character_states: prev.initial_character_states.map((c, i) =>
                          i === idx ? { ...c, position: val } : c
                        ),
                      }));
                    }}
                    className="w-full min-h-[36px] rounded-lg bg-[#130C08] border border-white/[0.1] px-2.5 py-1 text-xs text-[#F4F4F5] outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-[#8E8E98] mb-0.5">Clothing</label>
                <input
                  type="text"
                  value={st.clothing}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDraft((prev) => ({
                      ...prev,
                      initial_character_states: prev.initial_character_states.map((c, i) =>
                        i === idx ? { ...c, clothing: val } : c
                      ),
                    }));
                  }}
                  className="w-full min-h-[36px] rounded-lg bg-[#130C08] border border-white/[0.1] px-2.5 py-1 text-xs text-[#F4F4F5] outline-none"
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Module C: Prop Continuity */}
      <div className="rounded-xl bg-[#130C08] border border-white/[0.08] p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#E6C775]">
          <Box className="w-4 h-4" />
          <span>C. Props &amp; Ownership Tracking ({draft.props.length})</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {draft.props.map((pr, idx) => (
            <div
              key={pr.prop_id}
              className="p-3 rounded-lg bg-[#1C120D] border border-white/[0.07] space-y-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#F4F4F5] truncate">{pr.name}</span>
                <StudioSelect
                  aria-label={`State for ${pr.name}`}
                  selectSize="sm"
                  value={pr.state}
                  onChange={(e) => {
                    const val = e.target.value as PropStateValue;
                    setDraft((prev) => ({
                      ...prev,
                      props: prev.props.map((item, i) =>
                        i === idx ? { ...item, state: val } : item
                      ),
                    }));
                  }}
                  className="!min-h-[34px] !py-1 !pl-2 !pr-7 !text-xs font-mono !text-[#E6C775] !border-[#C9A24D]/35"
                >
                  {propStates.map((sv) => (
                    <option key={sv} value={sv}>
                      {sv}
                    </option>
                  ))}
                </StudioSelect>
              </div>
              <input
                type="text"
                value={pr.current_location}
                onChange={(e) => {
                  const val = e.target.value;
                  setDraft((prev) => ({
                    ...prev,
                    props: prev.props.map((item, i) =>
                      i === idx ? { ...item, current_location: val } : item
                    ),
                  }));
                }}
                aria-label={`Location for ${pr.name}`}
                className="w-full min-h-[36px] rounded-lg bg-[#130C08] border border-white/[0.1] px-2.5 py-1 text-xs text-[#D4D4D8] outline-none"
              />
            </div>
          ))}
        </div>
      </div>

      {/* Module D: Ordered Atomic Action Beats */}
      <div className="rounded-xl bg-[#130C08] border border-white/[0.08] p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#E6C775]">
          <Compass className="w-4 h-4" />
          <span>D. Atomic Action Beats &amp; Causal Ordering ({draft.action_beats.length})</span>
        </div>
        <div className="space-y-2 max-h-[240px] overflow-y-auto pr-1">
          {draft.action_beats.map((beat) => (
            <div
              key={beat.beat_id}
              className="p-3 rounded-lg bg-[#1C120D] border border-white/[0.07] text-xs space-y-1"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[#E6C775]">
                  #{beat.order_index} · {beat.beat_id} ({beat.duration_guidance})
                </span>
                {beat.required_previous_action_id && (
                  <span className="font-mono text-[#93C5FD]">
                    Prev: {beat.required_previous_action_id}
                  </span>
                )}
              </div>
              <p className="text-[#F4F4F5] leading-relaxed">{beat.action_description}</p>
              <p className="text-[#A1A1AA]">
                {beat.starting_state} → {beat.ending_state}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Module G: Continuity & Ambiguity Findings */}
      <div className="rounded-xl bg-[#130C08] border border-white/[0.08] p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#E6C775]">
          <ShieldAlert className="w-4 h-4" />
          <span>
            G. Continuity &amp; Ambiguity Findings ({draft.continuity_findings.length})
          </span>
        </div>
        {draft.continuity_findings.length === 0 ? (
          <p className="text-xs text-[#4ADE80] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Zero continuity conflicts or unresolved ambiguities detected.</span>
          </p>
        ) : (
          <div className="space-y-2">
            {draft.continuity_findings.map((finding, idx) => (
              <div
                key={finding.finding_id}
                className="p-3 rounded-lg bg-[#1C120D] border border-white/[0.07] flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 text-xs"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <AlertTriangle
                      className={`w-3.5 h-3.5 shrink-0 ${
                        finding.resolved ? 'text-[#4ADE80]' : 'text-[#F59E0B]'
                      }`}
                    />
                    <span className="font-mono font-semibold text-[#E6C775]">
                      {finding.rule_code}
                    </span>
                    {finding.requires_user_review && (
                      <span className="text-[#F59E0B] font-mono text-xs">
                        · User Review
                      </span>
                    )}
                  </div>
                  <p className="text-[#F4F4F5] leading-relaxed">{finding.message}</p>
                  <p className="text-[#A1A1AA]">Fix: {finding.suggested_fix}</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      continuity_findings: prev.continuity_findings.map((item, i) =>
                        i === idx ? { ...item, resolved: !item.resolved } : item
                      ),
                    }))
                  }
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 transition-colors ${
                    finding.resolved
                      ? 'bg-[#22C55E]/15 text-[#4ADE80] border border-[#22C55E]/35'
                      : 'bg-[#C9A24D] hover:bg-[#D8B45E] text-[#130C08]'
                  }`}
                >
                  {finding.resolved ? 'Resolved' : 'Mark Resolved'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modules E & F Summary */}
      {draft.frame_states.length > 0 && (
        <div className="rounded-xl bg-[#130C08] border border-white/[0.08] p-4 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#E6C775]">
            <Film className="w-4 h-4" />
            <span>E &amp; F. Linked Start/End Frame States ({draft.frame_states.length})</span>
          </div>
          <p className="text-xs text-[#A1A1AA]">
            {draft.frame_states.length} explicit frame visual states tracked across shots with inherited End-to-Start continuity.
          </p>
        </div>
      )}
    </div>
  );
};
