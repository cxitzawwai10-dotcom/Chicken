import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  MapPin,
  Package,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { allocateId, nowIso } from '../core/studioEngine';
import type {
  CharacterRecord,
  ConfirmedFact,
  ImportantObject,
  LocationRecord,
  NovelProject,
} from '../core/types';
import type { StudioSection } from './DashboardPanel';
import { NovelWorkspaceChrome } from './NovelWorkspaceChrome';

interface StoryBiblePanelProps {
  project: NovelProject;
  isBusy: boolean;
  onUpdateProject: (patch: Partial<NovelProject>) => Promise<void | boolean>;
  onNavigateSection?: (section: StudioSection) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

type BibleSubTab = 'characters' | 'locations' | 'props' | 'facts';

export const StoryBiblePanel: React.FC<StoryBiblePanelProps> = ({
  project,
  isBusy,
  onUpdateProject,
  onNavigateSection,
  onDirtyChange,
}) => {
  const [tab, setTab] = useState<BibleSubTab>('characters');
  const [characters, setCharacters] = useState<CharacterRecord[]>(
    project.characters
  );
  const [locations, setLocations] = useState<LocationRecord[]>(
    project.world.locations
  );
  const [propsList, setPropsList] = useState<ImportantObject[]>(
    project.world.important_objects
  );
  const [facts, setFacts] = useState<ConfirmedFact[]>(
    project.story_memory.permanent_facts
  );
  const [newFactText, setNewFactText] = useState('');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [expandedEntityIds, setExpandedEntityIds] = useState<Record<string, boolean>>({});
  const toggleEntity = (id: string) =>
    setExpandedEntityIds((prev) => ({ ...prev, [id]: !prev[id] }));

  React.useEffect(() => {
    setCharacters(project.characters);
    setLocations(project.world.locations);
    setPropsList(project.world.important_objects);
    setFacts(project.story_memory.permanent_facts);
  }, [
    project.project.project_id,
    project.characters,
    project.world.locations,
    project.world.important_objects,
    project.story_memory.permanent_facts,
  ]);

  const isDirty = React.useMemo(
    () =>
      JSON.stringify({ characters, locations, propsList, facts }) !==
        JSON.stringify({
          characters: project.characters,
          locations: project.world.locations,
          propsList: project.world.important_objects,
          facts: project.story_memory.permanent_facts,
        }) || Boolean(newFactText.trim()),
    [
      characters,
      locations,
      propsList,
      facts,
      newFactText,
      project.characters,
      project.world.locations,
      project.world.important_objects,
      project.story_memory.permanent_facts,
    ]
  );

  React.useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => {
      onDirtyChange?.(false);
    };
  }, [isDirty, onDirtyChange]);

  const handleSaveAll = async () => {
    const clone = structuredClone(project);
    clone.characters = characters;
    clone.world.locations = locations;
    clone.world.important_objects = propsList;
    clone.story_memory.permanent_facts = facts;
    clone.story_memory.character_states = characters;
    const saved = await onUpdateProject({
      characters: clone.characters,
      world: clone.world,
      story_memory: clone.story_memory,
    });
    if (saved === false) return;
    setSavedNotice('Story Bible saved');
    setTimeout(() => setSavedNotice(null), 2500);
  };

  const updateCharacterVoiceProfile = (
    index: number,
    field: keyof NonNullable<CharacterRecord['identity']['voice_profile']>,
    value: string
  ) => {
    const next = [...characters];
    const current = next[index].identity.voice_profile ?? {
      pitch: '',
      timbre: '',
      resonance: '',
      speaking_pace: '',
      accent_and_dialect: '',
      articulation: '',
      emotional_baseline: '',
      vocal_signature: '',
      consistency_constraints: [],
    };
    next[index] = {
      ...next[index],
      identity: {
        ...next[index].identity,
        voice_profile: {
          ...current,
          [field]: field === 'consistency_constraints' ? value.split(/\r?\n/).map((v) => v.trim()).filter(Boolean) : value,
        },
      },
    };
    setCharacters(next);
  };

  const handleAddCharacter = () => {
    const temp = structuredClone(project);
    temp.used_ids = Array.from(
      new Set([...temp.used_ids, ...characters.map((c) => c.character_id)])
    );
    const id = allocateId(temp, 'CHAR');
    const newChar: CharacterRecord = {
      character_id: id,
      character_name: 'ဇာတ်ကောင်အသစ်',
      identity: {
        age: '',
        role: 'Supporting Character',
        appearance: '',
        personality: '',
        backstory: '',
        speech_pattern: '',
        voice_profile: { pitch: '', timbre: '', resonance: '', speaking_pace: '', accent_and_dialect: '', articulation: '', emotional_baseline: '', vocal_signature: '', consistency_constraints: [] },
        arc_goal: '',
      },
      current_state: {
        location_id: locations[0]?.location_id ?? null,
        location_name: locations[0]?.name ?? '',
        physical_condition: 'ကျန်းမာ',
        emotional_condition: 'တည်ငြိမ်',
        knowledge: [],
        relationships: [],
        possessions: [],
        clothing: '',
      },
      state_history: [],
    };
    setCharacters((prev) => [newChar, ...prev]);
    setExpandedEntityIds((prev) => ({ ...prev, [id]: true }));
  };

  const handleAddLocation = () => {
    const temp = structuredClone(project);
    temp.used_ids = Array.from(
      new Set([...temp.used_ids, ...locations.map((l) => l.location_id)])
    );
    const id = allocateId(temp, 'LOC');
    setLocations((prev) => [
      {
        location_id: id,
        name: 'တည်နေရာအသစ်',
        atmosphere: '',
        visual_details: '',
        story_significance: '',
      },
      ...prev,
    ]);
    setExpandedEntityIds((prev) => ({ ...prev, [id]: true }));
  };

  const handleAddProp = () => {
    const temp = structuredClone(project);
    temp.used_ids = Array.from(
      new Set([...temp.used_ids, ...propsList.map((o) => o.object_id)])
    );
    const id = allocateId(temp, 'OBJ');
    setPropsList((prev) => [
      {
        object_id: id,
        name: 'အရေးကြီးပစ္စည်းအသစ်',
        description: '',
        current_owner_id: characters[0]?.character_id ?? null,
        current_location_id: locations[0]?.location_id ?? null,
        narrative_role: '',
      },
      ...prev,
    ]);
    setExpandedEntityIds((prev) => ({ ...prev, [id]: true }));
  };

  const handleAddFact = () => {
    if (!newFactText.trim()) return;
    const temp = structuredClone(project);
    temp.used_ids = Array.from(
      new Set([...temp.used_ids, ...facts.map((f) => f.fact_id)])
    );
    const id = allocateId(temp, 'FACT');
    setFacts((prev) => [
      {
        fact_id: id,
        fact: newFactText.trim(),
        source_stage: 'STORY_BIBLE_MANUAL',
        confirmed_at: nowIso(),
        provenance: 'user_defined',
      },
      ...prev,
    ]);
    setNewFactText('');
  };

  return (
    <div className="space-y-5 pb-14">
      {/* SECTION 1 & SECTION 6: Novel Header + Internal Stage Workspace Nav */}
      <NovelWorkspaceChrome
        project={project}
        activeStage="bible"
        subtitle="Maintain canon Characters, Locations, Important Props, and Permanent Story Facts across every chapter."
        isDirty={isDirty}
        saveFeedback={savedNotice}
        onBack={onNavigateSection ? () => onNavigateSection('architect') : undefined}
        backLabel="Architect"
        onNavigate={onNavigateSection}
        rightActions={
          <button
            type="button"
            onClick={handleSaveAll}
            disabled={isBusy}
            className="min-h-[44px] px-5 py-2 text-xs font-semibold bg-[#C9A24D] hover:bg-[#D8B45F] text-[#130C08] rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-2 disabled:opacity-50"
          >
            <Save className="w-4 h-4" strokeWidth={1.75} />
            <span>Save Story Bible</span>
          </button>
        }
      />

      {/* Segmented Sub-tabs */}
      <div
        role="tablist"
        aria-label="Story Bible entities"
        className="flex items-center gap-1.5 p-1.5 bg-[#19100B] border border-white/[0.08] rounded-xl overflow-x-auto no-scrollbar"
      >
        {(
          [
            {
              id: 'characters',
              label: `Characters (${characters.length})`,
              icon: Users,
            },
            {
              id: 'locations',
              label: `Locations (${locations.length})`,
              icon: MapPin,
            },
            { id: 'props', label: `Props (${propsList.length})`, icon: Package },
            {
              id: 'facts',
              label: `Permanent Facts (${facts.length})`,
              icon: ShieldCheck,
            },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              className={`min-h-[42px] px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                active
                  ? 'bg-[#291A12] text-[#E6C775] border border-[#C9A24D]/45'
                  : 'text-[#A1A1AA] hover:text-[#F4F4F5] border border-transparent'
              }`}
            >
              <Icon className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      <p className="text-[11px] text-[#8E8E98] leading-snug">
        Character Appearance &amp; Clothing details here keep both your Burmese chapters and Process 02 video prompts visually consistent. Click any card to edit details.
      </p>

      {/* CHARACTERS */}
      {tab === 'characters' && (
        <section className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleAddCharacter}
              className="min-h-[44px] px-4 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5 transition-colors"
            >
              <Plus className="w-4 h-4 text-[#C9A24D]" strokeWidth={1.75} />
              <span>Add Character</span>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {characters.map((ch, idx) => {
              const isOpen = Boolean(expandedEntityIds[ch.character_id]);
              return (
                <div
                  key={ch.character_id}
                  className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-4 sm:p-5 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => toggleEntity(ch.character_id)}
                      className="flex-1 min-w-0 min-h-[44px] text-left flex items-start justify-between gap-3 rounded-lg hover:bg-white/[0.02] p-1 -m-1 transition-colors"
                    >
                      <div className="min-w-0">
                        <span className="text-[11px] font-mono text-[#E6C775]">
                          {ch.character_id}
                        </span>
                        <h3 className="font-serif text-base font-semibold text-[#F4F4F5] truncate">
                          {ch.character_name || 'Unnamed Character'}
                        </h3>
                        <p className="text-xs text-[#A1A1AA] truncate">
                          {ch.identity.role || 'Role not set'}
                          {ch.current_state.clothing ? ` · ${ch.current_state.clothing}` : ''}
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#E6C775] shrink-0 pt-1">
                        <span>{isOpen ? 'Done' : 'Edit'}</span>
                        {isOpen ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${ch.character_name}`}
                      onClick={() =>
                        setCharacters(characters.filter((_, i) => i !== idx))
                      }
                      className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-lg text-[#71717A] hover:text-[#FCA5A5] hover:bg-white/[0.04] transition-colors shrink-0"
                    >
                      <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                    </button>
                  </div>

                  {isOpen && (
                    <div className="pt-3 border-t border-white/[0.07] space-y-3.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                        <div>
                          <label className="block text-xs text-[#A1A1AA] mb-1">
                            Character Name <span className="text-[#C9A24D]">· ID: {ch.character_id}</span>
                          </label>
                          <input
                            type="text"
                            value={ch.character_name}
                            onChange={(e) => {
                              const next = [...characters];
                              next[idx] = { ...ch, character_name: e.target.value };
                              setCharacters(next);
                            }}
                            className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] px-3 py-2 text-sm text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-[#A1A1AA] mb-1">
                            Role &amp; Age
                          </label>
                          <input
                            type="text"
                            value={ch.identity.role}
                            onChange={(e) => {
                              const next = [...characters];
                              next[idx] = {
                                ...ch,
                                identity: { ...ch.identity, role: e.target.value },
                              };
                              setCharacters(next);
                            }}
                            className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] px-3 py-2 text-sm text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs text-[#A1A1AA] mb-1">
                          Appearance (ပြင်ပသွင်ပြင် — Visual Continuity)
                        </label>
                        <textarea
                          rows={2}
                          value={ch.identity.appearance}
                          onChange={(e) => {
                            const next = [...characters];
                            next[idx] = {
                              ...ch,
                              identity: {
                                ...ch.identity,
                                appearance: e.target.value,
                              },
                            };
                            setCharacters(next);
                          }}
                          className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] px-3 py-2 text-sm text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs text-[#A1A1AA] mb-1">Speech Pattern (စကားပြောဟန်၊ စကားလုံးရွေးချယ်မှု)</label>
                        <textarea
                          rows={2}
                          value={ch.identity.speech_pattern}
                          onChange={(e) => {
                            const next = [...characters];
                            next[idx] = { ...ch, identity: { ...ch.identity, speech_pattern: e.target.value } };
                            setCharacters(next);
                          }}
                          className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] px-3 py-2 text-sm text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
                        />
                      </div>

                      <div className="rounded-xl border border-[#C9A24D]/20 bg-[#130C08]/60 p-3 space-y-3">
                        <div className="text-xs font-semibold text-[#E8C875]">Voice Identity (အသံအမှတ်အသား)</div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {([
                            ['pitch', 'Pitch (အသံအနိမ့်အမြင့်)'],
                            ['timbre', 'Timbre (အသံအရောင်)'],
                            ['resonance', 'Resonance (အသံတုန်ခါမှု)'],
                            ['speaking_pace', 'Speaking Pace (ပြောနှုန်း)'],
                            ['accent_and_dialect', 'Accent / Dialect (လေယူလေသိမ်း)'],
                            ['articulation', 'Articulation (အသံထွက်ပုံ)'],
                            ['emotional_baseline', 'Emotional Baseline (အခြေခံအသံခံစားချက်)'],
                            ['vocal_signature', 'Vocal Signature (ထူးခြားသောအသံလက္ခဏာ)'],
                          ] as const).map(([field, label]) => (
                            <div key={field}>
                              <label className="block text-xs text-[#A1A1AA] mb-1">{label}</label>
                              <input
                                type="text"
                                value={ch.identity.voice_profile?.[field] ?? ''}
                                onChange={(e) => updateCharacterVoiceProfile(idx, field, e.target.value)}
                                className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] px-3 py-2 text-sm text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
                              />
                            </div>
                          ))}
                        </div>
                        <div>
                          <label className="block text-xs text-[#A1A1AA] mb-1">Voice Consistency Constraints (အသံမပြောင်းလဲစေရန် စည်းကမ်းများ — တစ်ကြောင်းလျှင် တစ်ခု)</label>
                          <textarea
                            rows={2}
                            value={(ch.identity.voice_profile?.consistency_constraints ?? []).join('\n')}
                            onChange={(e) => updateCharacterVoiceProfile(idx, 'consistency_constraints', e.target.value)}
                            className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] px-3 py-2 text-sm text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs text-[#A1A1AA] mb-1">
                          Clothing (ဝတ်စားဆင်ယင်မှု)
                        </label>
                        <input
                          type="text"
                          value={ch.current_state.clothing}
                          onChange={(e) => {
                            const next = [...characters];
                            next[idx] = {
                              ...ch,
                              current_state: {
                                ...ch.current_state,
                                clothing: e.target.value,
                              },
                            };
                            setCharacters(next);
                          }}
                          className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] px-3 py-2 text-sm text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs text-[#A1A1AA] mb-1">
                          Personality (စရိုက်လက္ခဏာ)
                        </label>
                        <textarea
                          rows={2}
                          value={ch.identity.personality}
                          onChange={(e) => {
                            const next = [...characters];
                            next[idx] = {
                              ...ch,
                              identity: {
                                ...ch.identity,
                                personality: e.target.value,
                              },
                            };
                            setCharacters(next);
                          }}
                          className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] px-3 py-2 text-sm text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs text-[#A1A1AA] mb-1">
                          Relationships (ဆက်ဆံရေး — semicolon separated)
                        </label>
                        <input
                          type="text"
                          value={ch.current_state.relationships
                            .map(
                              (r) => `${r.target_character_name}: ${r.relation_type}`
                            )
                            .join('; ')}
                          onChange={(e) => {
                            const parts = e.target.value
                              .split(';')
                              .map((s) => s.trim())
                              .filter(Boolean);
                            const next = [...characters];
                            next[idx] = {
                              ...ch,
                              current_state: {
                                ...ch.current_state,
                                relationships: parts.map((p) => {
                                  const [name, rel] = p
                                    .split(':')
                                    .map((x) => x.trim());
                                  return {
                                    target_character_id: '',
                                    target_character_name: name || p,
                                    relation_type: rel || 'Connected',
                                    dynamic_notes: '',
                                  };
                                }),
                              },
                            };
                            setCharacters(next);
                          }}
                          placeholder="မေသူဇာ: Investigative Partner; ဦးဘမြင့်: Mentor"
                          className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] px-3 py-2 text-sm text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* LOCATIONS */}
      {tab === 'locations' && (
        <section className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleAddLocation}
              className="min-h-[44px] px-4 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5 transition-colors"
            >
              <Plus className="w-4 h-4 text-[#C9A24D]" strokeWidth={1.75} />
              <span>Add Location</span>
            </button>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {locations.map((loc, idx) => {
              const isOpen = Boolean(expandedEntityIds[loc.location_id]);
              return (
                <div
                  key={loc.location_id}
                  className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-4 sm:p-5 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => toggleEntity(loc.location_id)}
                      className="flex-1 min-w-0 min-h-[44px] text-left flex items-start justify-between gap-3 rounded-lg hover:bg-white/[0.02] p-1 -m-1 transition-colors"
                    >
                      <div className="min-w-0">
                        <span className="text-[11px] font-mono text-[#E6C775]">
                          {loc.location_id}
                        </span>
                        <h3 className="font-serif text-base font-semibold text-[#F4F4F5] truncate">
                          {loc.name || 'Unnamed Location'}
                        </h3>
                        <p className="text-xs text-[#A1A1AA] truncate">
                          {loc.atmosphere || loc.visual_details || 'Click to add visual details'}
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#E6C775] shrink-0 pt-1">
                        <span>{isOpen ? 'Done' : 'Edit'}</span>
                        {isOpen ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${loc.name}`}
                      onClick={() =>
                        setLocations(locations.filter((_, i) => i !== idx))
                      }
                      className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-lg text-[#71717A] hover:text-[#FCA5A5] hover:bg-white/[0.04] shrink-0"
                    >
                      <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                    </button>
                  </div>

                  {isOpen && (
                    <div className="pt-3 border-t border-white/[0.07] space-y-3">
                      <input
                        type="text"
                        value={loc.name}
                        onChange={(e) => {
                          const next = [...locations];
                          next[idx] = { ...loc, name: e.target.value };
                          setLocations(next);
                        }}
                        placeholder="Location Name"
                        className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] px-3 py-2 text-sm font-semibold text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
                      />
                      <textarea
                        rows={2}
                        value={loc.visual_details}
                        onChange={(e) => {
                          const next = [...locations];
                          next[idx] = { ...loc, visual_details: e.target.value };
                          setLocations(next);
                        }}
                        placeholder="Visual Details (architecture, lighting, textures)"
                        className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] px-3 py-2 text-sm text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
                      />
                      <input
                        type="text"
                        value={loc.atmosphere}
                        onChange={(e) => {
                          const next = [...locations];
                          next[idx] = { ...loc, atmosphere: e.target.value };
                          setLocations(next);
                        }}
                        placeholder="Atmosphere & Mood"
                        className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] px-3 py-2 text-sm text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* PROPS */}
      {tab === 'props' && (
        <section className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleAddProp}
              className="min-h-[44px] px-4 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5 transition-colors"
            >
              <Plus className="w-4 h-4 text-[#C9A24D]" strokeWidth={1.75} />
              <span>Add Prop</span>
            </button>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {propsList.map((prop, idx) => {
              const isOpen = Boolean(expandedEntityIds[prop.object_id]);
              return (
                <div
                  key={prop.object_id}
                  className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-4 sm:p-5 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => toggleEntity(prop.object_id)}
                      className="flex-1 min-w-0 min-h-[44px] text-left flex items-start justify-between gap-3 rounded-lg hover:bg-white/[0.02] p-1 -m-1 transition-colors"
                    >
                      <div className="min-w-0">
                        <span className="text-[11px] font-mono text-[#E6C775]">
                          {prop.object_id}
                        </span>
                        <h3 className="font-serif text-base font-semibold text-[#F4F4F5] truncate">
                          {prop.name || 'Unnamed Prop'}
                        </h3>
                        <p className="text-xs text-[#A1A1AA] truncate">
                          {prop.narrative_role || prop.description || 'Click to edit prop details'}
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#E6C775] shrink-0 pt-1">
                        <span>{isOpen ? 'Done' : 'Edit'}</span>
                        {isOpen ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${prop.name}`}
                      onClick={() =>
                        setPropsList(propsList.filter((_, i) => i !== idx))
                      }
                      className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-lg text-[#71717A] hover:text-[#FCA5A5] hover:bg-white/[0.04] shrink-0"
                    >
                      <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                    </button>
                  </div>

                  {isOpen && (
                    <div className="pt-3 border-t border-white/[0.07] space-y-3">
                      <input
                        type="text"
                        value={prop.name}
                        onChange={(e) => {
                          const next = [...propsList];
                          next[idx] = { ...prop, name: e.target.value };
                          setPropsList(next);
                        }}
                        className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] px-3 py-2 text-sm font-semibold text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
                      />
                      <textarea
                        rows={2}
                        value={prop.description}
                        onChange={(e) => {
                          const next = [...propsList];
                          next[idx] = { ...prop, description: e.target.value };
                          setPropsList(next);
                        }}
                        placeholder="Visual & physical description"
                        className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] px-3 py-2 text-sm text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
                      />
                      <input
                        type="text"
                        value={prop.narrative_role}
                        onChange={(e) => {
                          const next = [...propsList];
                          next[idx] = { ...prop, narrative_role: e.target.value };
                          setPropsList(next);
                        }}
                        placeholder="Narrative Significance"
                        className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] px-3 py-2 text-sm text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* IMPORTANT STORY FACTS */}
      {tab === 'facts' && (
        <section className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={newFactText}
              onChange={(e) => setNewFactText(e.target.value)}
              placeholder="အတည်ပြုပြီးသော ဇာတ်လမ်းအချက်အလက်အသစ် ထည့်သွင်းပါ..."
              className="flex-1 min-w-0 rounded-lg bg-[#130C08] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F4F4F5] placeholder-[#71717A] focus:outline-none focus:border-[#C9A24D]"
            />
            <button
              type="button"
              onClick={handleAddFact}
              className="min-h-[44px] px-4 py-2 text-xs font-semibold bg-[#C9A24D] hover:bg-[#D8B45F] text-[#130C08] rounded-lg shrink-0"
            >
              Add Permanent Fact
            </button>
          </div>

          <div className="space-y-2.5">
            {facts.map((f, idx) => (
              <div
                key={f.fact_id}
                className="p-3.5 bg-[#130C08] border border-white/[0.07] rounded-lg flex items-start justify-between gap-3"
              >
                <div className="space-y-1">
                  <span className="text-xs font-mono text-[#E6C775]">
                    {f.fact_id} · {f.source_stage}
                  </span>
                  <p className="text-sm text-[#F4F4F5]">{f.fact}</p>
                </div>
                <button
                  type="button"
                  aria-label={`Delete ${f.fact_id}`}
                  onClick={() => setFacts(facts.filter((_, i) => i !== idx))}
                  className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-lg text-[#71717A] hover:text-[#FCA5A5] shrink-0"
                >
                  <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
