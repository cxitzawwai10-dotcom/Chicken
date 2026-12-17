export const STORY_IDEAS_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    ideas: {
      type: 'ARRAY',
      minItems: 1,
      maxItems: 1,
      items: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          genre: { type: 'STRING' },
          core_premise: { type: 'STRING' },
          setting_and_era: { type: 'STRING' },
          main_theme: { type: 'STRING' },
          main_character_concept: { type: 'STRING' },
          character_id: { type: 'STRING' },
          character_name: { type: 'STRING' },
          localized_name_my: { type: 'STRING' },
          character_architecture: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                character_id: { type: 'STRING' },
                character_name: { type: 'STRING' },
                localized_name_my: { type: 'STRING' },
              },
              required: ['character_id', 'character_name'],
            },
          }, 
          central_conflict: { type: 'STRING' },
          planned_ending: { type: 'STRING' },
          unique_hook: { type: 'STRING' },
          short_synopsis: { type: 'STRING' },
          cinematic_appeal: { type: 'STRING' },
        },
        required: [
          'title',
          'genre',
          'core_premise',
          'setting_and_era',
          'main_theme',
          'main_character_concept',
          'central_conflict',
          'planned_ending',
          'unique_hook',
          'short_synopsis',
          'cinematic_appeal',
        ],
      },
    },
  },
  required: ['ideas'],
};

export const STORY_CONCEPT_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    concept_summary: { type: 'STRING' },
    logline: { type: 'STRING' },
    target_tone: { type: 'STRING' },
    visual_direction: { type: 'STRING' },
    character_architecture: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                character_id: { type: 'STRING' },
                character_name: { type: 'STRING' },
                localized_name_my: { type: 'STRING' },
              },
              required: ['character_id', 'character_name'],
            },
          },
  },
  required: ['concept_summary', 'logline', 'target_tone', 'visual_direction'], 
};

export const INTERPRET_STORY_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    extracted_title: { type: 'STRING' },
    extracted_genres: { type: 'ARRAY', items: { type: 'STRING' } },
    extracted_setting: { type: 'STRING' },
    extracted_themes: { type: 'ARRAY', items: { type: 'STRING' } },
    extracted_characters: { type: 'ARRAY', items: { type: 'STRING' } },
    extracted_conflict: { type: 'STRING' },
    extracted_ending: { type: 'STRING' },
    user_defined_facts: { type: 'ARRAY', items: { type: 'STRING' } },
    ai_suggestions: { type: 'ARRAY', items: { type: 'STRING' } },
    contradictions_detected: { type: 'ARRAY', items: { type: 'STRING' } },
    open_plot_hooks: { type: 'ARRAY', items: { type: 'STRING' } },
    narrative_questions: { type: 'ARRAY', items: { type: 'STRING' } },
    initial_story_concept: { type: 'STRING' },
    missing_information_report: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          field: { type: 'STRING' },
          question_my: { type: 'STRING' },
          importance: { type: 'STRING', enum: ['required', 'recommended'] },
          status: { type: 'STRING', enum: ['missing', 'resolved', 'unknown'] },
        },
        required: ['field', 'question_my', 'importance', 'status'],
      },
    },
  },
  required: [
    'extracted_title',
    'extracted_genres',
    'extracted_setting',
    'extracted_themes',
    'extracted_characters',
    'extracted_conflict',
    'extracted_ending',
    'user_defined_facts',
    'ai_suggestions',
    'contradictions_detected',
    'open_plot_hooks',
    'narrative_questions',
    'initial_story_concept',
    'missing_information_report',
  ],
};

export const STORY_ARCHITECTURE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    genre: { type: 'ARRAY', items: { type: 'STRING' } },
    story_bible: {
      type: 'OBJECT',
      properties: {
        premise: { type: 'STRING' },
        theme: { type: 'ARRAY', items: { type: 'STRING' } },
        tone: { type: 'STRING' },
        point_of_view: { type: 'STRING' },
        writing_style: { type: 'STRING' },
        central_conflict: { type: 'STRING' },
        beginning_arc: { type: 'STRING' },
        development_arc: { type: 'STRING' },
        climax_arc: { type: 'STRING' },
        planned_ending: { type: 'STRING' },
        major_revelations: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: [
        'premise',
        'theme',
        'tone',
        'point_of_view',
        'writing_style',
        'central_conflict',
        'beginning_arc',
        'development_arc',
        'climax_arc',
        'planned_ending',
        'major_revelations',
      ],
    },
    characters: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          character_id: { type: 'STRING' },
          character_name: { type: 'STRING' },
          age: { type: 'STRING' },
          role: { type: 'STRING' },
          appearance: { type: 'STRING' },
          personality: { type: 'STRING' },
          backstory: { type: 'STRING' },
          speech_pattern: { type: 'STRING' },
          arc_goal: { type: 'STRING' },
          initial_location_id: { type: 'STRING' },
          initial_location_name: { type: 'STRING' },
          initial_clothing: { type: 'STRING' },
          initial_possessions: { type: 'ARRAY', items: { type: 'STRING' } },
          initial_emotional_condition: { type: 'STRING' },
        },
        required: [
          'character_id',
          'character_name',
          'age',
          'role',
          'appearance',
          'personality',
          'backstory',
          'speech_pattern',
          'arc_goal',
          'initial_location_id',
          'initial_location_name',
          'initial_clothing',
          'initial_possessions',
          'initial_emotional_condition',
        ],
      },
    },
    world: {
      type: 'OBJECT',
      properties: {
        era_and_geography: { type: 'STRING' },
        social_context: { type: 'STRING' },
        rules: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              rule_id: { type: 'STRING' },
              title: { type: 'STRING' },
              description: { type: 'STRING' },
              scope: { type: 'STRING' },
            },
            required: ['rule_id', 'title', 'description', 'scope'],
          },
        },
        locations: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              location_id: { type: 'STRING' },
              name: { type: 'STRING' },
              atmosphere: { type: 'STRING' },
              visual_details: { type: 'STRING' },
              story_significance: { type: 'STRING' },
            },
            required: ['location_id', 'name', 'atmosphere', 'visual_details', 'story_significance'],
          },
        },
        important_objects: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              object_id: { type: 'STRING' },
              name: { type: 'STRING' },
              description: { type: 'STRING' },
              narrative_role: { type: 'STRING' },
            },
            required: ['object_id', 'name', 'description', 'narrative_role'],
          },
        },
      },
      required: ['era_and_geography', 'social_context', 'rules', 'locations', 'important_objects'],
    },
    chapter_outline: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          chapter_id: { type: 'STRING' },
          chapter_number: { type: 'INTEGER' },
          title: { type: 'STRING' },
          objective: { type: 'STRING' },
          key_turning_point: { type: 'STRING' },
          planned_parts: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                part_number: { type: 'INTEGER' },
                title: { type: 'STRING' },
                narrative_objective: { type: 'STRING' },
                expected_characters: { type: 'ARRAY', items: { type: 'STRING' } },
                location_id: { type: 'STRING' },
              },
              required: [
                'part_number',
                'title',
                'narrative_objective',
                'expected_characters',
                'location_id',
              ],
            },
          },
        },
        required: [
          'chapter_id',
          'chapter_number',
          'title',
          'objective',
          'key_turning_point',
          'planned_parts',
        ],
      },
    },
    initial_plot_threads: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          thread_id: { type: 'STRING' },
          title: { type: 'STRING' },
          description: { type: 'STRING' },
          planned_resolution: { type: 'STRING' },
        },
        required: ['thread_id', 'title', 'description', 'planned_resolution'],
      },
    },
  },
  required: [
    'title',
    'genre',
    'story_bible',
    'characters',
    'world',
    'chapter_outline',
    'initial_plot_threads',
  ],
};

export const NOVEL_PART_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    narrative_objective: { type: 'STRING' },
    estimated_length: { type: 'STRING' },
    opening_state: { type: 'STRING' },
    novel_text: { type: 'STRING' },
    ending_state: { type: 'STRING' },
    part_summary: { type: 'STRING' },
    continuity_issues: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          severity: { type: 'STRING' },
          category: { type: 'STRING' },
          description: { type: 'STRING' },
          suggested_fix: { type: 'STRING' },
        },
        required: ['severity', 'category', 'description', 'suggested_fix'],
      },
    },
    quality_report: {
      type: 'OBJECT',
      properties: {
        score: { type: 'INTEGER' },
        overall_result: { type: 'STRING' },
        strengths: { type: 'ARRAY', items: { type: 'STRING' } },
        weaknesses: { type: 'ARRAY', items: { type: 'STRING' } },
        required_corrections: { type: 'ARRAY', items: { type: 'STRING' } },
        optional_improvements: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: [
        'score',
        'overall_result',
        'strengths',
        'weaknesses',
        'required_corrections',
        'optional_improvements',
      ],
    },
    memory_update_proposal: {
      type: 'OBJECT',
      properties: {
        new_facts: { type: 'ARRAY', items: { type: 'STRING' } },
        character_changes: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              character_id: { type: 'STRING' },
              character_name: { type: 'STRING' },
              location_name: { type: 'STRING' },
              physical_condition: { type: 'STRING' },
              emotional_condition: { type: 'STRING' },
              new_knowledge: { type: 'ARRAY', items: { type: 'STRING' } },
              new_possessions: { type: 'ARRAY', items: { type: 'STRING' } },
              clothing: { type: 'STRING' },
              visual_change_note: { type: 'STRING' },
            },
            required: [
              'character_id',
              'character_name',
              'location_name',
              'physical_condition',
              'emotional_condition',
              'new_knowledge',
              'new_possessions',
              'clothing',
              'visual_change_note',
            ],
          },
        },
        timeline_events: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              event_description: { type: 'STRING' },
              story_time: { type: 'STRING' },
              involved_characters: { type: 'ARRAY', items: { type: 'STRING' } },
            },
            required: ['event_description', 'story_time', 'involved_characters'],
          },
        },
        plot_thread_changes: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              action: { type: 'STRING' },
              title: { type: 'STRING' },
              description: { type: 'STRING' },
            },
            required: ['action', 'title', 'description'],
          },
        },
      },
      required: ['new_facts', 'character_changes', 'timeline_events', 'plot_thread_changes'],
    },
  },
  required: [
    'title',
    'narrative_objective',
    'estimated_length',
    'opening_state',
    'novel_text',
    'ending_state',
    'part_summary',
    'continuity_issues',
    'quality_report',
    'memory_update_proposal',
  ],
};

export const REVALIDATE_PART_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    part_summary: { type: 'STRING' },
    ending_state: { type: 'STRING' },
    continuity_issues: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          severity: { type: 'STRING' },
          category: { type: 'STRING' },
          description: { type: 'STRING' },
          suggested_fix: { type: 'STRING' },
        },
        required: ['severity', 'category', 'description', 'suggested_fix'],
      },
    },
    quality_report: {
      type: 'OBJECT',
      properties: {
        score: { type: 'INTEGER' },
        overall_result: { type: 'STRING' },
        strengths: { type: 'ARRAY', items: { type: 'STRING' } },
        weaknesses: { type: 'ARRAY', items: { type: 'STRING' } },
        required_corrections: { type: 'ARRAY', items: { type: 'STRING' } },
        optional_improvements: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: [
        'score',
        'overall_result',
        'strengths',
        'weaknesses',
        'required_corrections',
        'optional_improvements',
      ],
    },
  },
  required: ['part_summary', 'ending_state', 'continuity_issues', 'quality_report'],
};

export const SCREENPLAY_BRIDGE_SCHEMA: Record<string, unknown> = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      scene_number: { type: 'INTEGER' },
      part_id: { type: 'STRING' },
      slugline: { type: 'STRING' },
      characters_present: { type: 'ARRAY', items: { type: 'STRING' } },
      visual_continuity_notes: { type: 'ARRAY', items: { type: 'STRING' } },
      dialogue_cues: { type: 'ARRAY', items: { type: 'STRING' } },
      suggested_shots: { type: 'ARRAY', items: { type: 'STRING' } },
      sfx_and_bgm_notes: { type: 'STRING' },
    },
    required: [
      'scene_number',
      'part_id',
      'slugline',
      'characters_present',
      'visual_continuity_notes',
      'dialogue_cues',
      'suggested_shots',
      'sfx_and_bgm_notes',
    ],
  },
};

export const CHAPTER_TO_SCENES_SCHEMA: Record<string, unknown> = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      scene_title: { type: 'STRING' },
      source_part_id: { type: 'STRING' },
      location: { type: 'STRING' },
      interior_or_exterior: { type: 'STRING' },
      day_or_night: { type: 'STRING' },
      characters: { type: 'ARRAY', items: { type: 'STRING' } },
      action: { type: 'STRING' },
      dialogue: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            character: { type: 'STRING' },
            parenthetical: { type: 'STRING' },
            line: { type: 'STRING' },
          },
          required: ['character', 'line'],
        },
      },
      emotional_tone: { type: 'STRING' },
      scene_description: { type: 'STRING' },
    },
    required: [
      'scene_title',
      'source_part_id',
      'location',
      'interior_or_exterior',
      'day_or_night',
      'characters',
      'action',
      'dialogue',
      'emotional_tone',
      'scene_description',
    ],
  },
};

export const SCENE_TO_SHOTS_SCHEMA: Record<string, unknown> = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      shot_duration: { type: 'STRING' },
      shot_type: { type: 'STRING' },
      camera_angle: { type: 'STRING' },
      camera_movement: { type: 'STRING' },
      lens: { type: 'STRING' },
      composition: { type: 'STRING' },
      character_position: { type: 'STRING' },
      character_action: { type: 'STRING' },
      facial_expression: { type: 'STRING' },
      environment: { type: 'STRING' },
      lighting: { type: 'STRING' },
      color_palette: { type: 'STRING' },
      first_frame_prompt: { type: 'STRING' },
      last_frame_prompt: { type: 'STRING' },
      motion_prompt: { type: 'STRING' },
      dialogue: { type: 'STRING' },
      voice_direction: { type: 'STRING' },
      sound_effects: { type: 'STRING' },
      ambient_sound: { type: 'STRING' },
      background_music: { type: 'STRING' },
      negative_prompt: { type: 'STRING' },
      continuity_notes: { type: 'STRING' },
    },
    required: [
      'shot_duration',
      'shot_type',
      'camera_angle',
      'camera_movement',
      'lens',
      'composition',
      'character_position',
      'character_action',
      'facial_expression',
      'environment',
      'lighting',
      'color_palette',
      'first_frame_prompt',
      'last_frame_prompt',
      'motion_prompt',
      'dialogue',
      'voice_direction',
      'sound_effects',
      'ambient_sound',
      'background_music',
      'negative_prompt',
      'continuity_notes',
    ],
  },
};

export const REFINE_SHOT_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    first_frame_prompt: { type: 'STRING' },
    last_frame_prompt: { type: 'STRING' },
    motion_prompt: { type: 'STRING' },
    negative_prompt: { type: 'STRING' },
  },
  required: ['first_frame_prompt', 'last_frame_prompt', 'motion_prompt', 'negative_prompt'],
};

export const ANIMATION_CLASSIFICATION_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    results: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          image_id: { type: 'STRING' },
          usable: { type: 'BOOLEAN' },
          unusable_reason: { type: 'STRING', nullable: true },
          primary_prediction: { type: 'STRING' },
          confidence_score: { type: 'NUMBER' },
          candidate_rankings: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                animationTypeId: { type: 'STRING' },
                score: { type: 'NUMBER' },
                reason: { type: 'STRING' },
              },
              required: ['animationTypeId', 'score', 'reason'],
            },
          },
          visual_characteristics: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
          classification_explanation: { type: 'STRING' },
          custom_style_label: { type: 'STRING', nullable: true },
          is_ambiguous: { type: 'BOOLEAN' },
          ambiguity_notes: { type: 'STRING', nullable: true },
          style_profile: {
            type: 'OBJECT',
            properties: {
              artAndRenderingStyle: { type: 'STRING' },
              lineArtAndOutline: { type: 'STRING' },
              colorPalette: { type: 'STRING' },
              lightingAndShading: { type: 'STRING' },
              textureAndMaterial: { type: 'STRING' },
              characterDesign: { type: 'STRING' },
              dimensionalityAndDepth: { type: 'STRING' },
              animationCharacteristics: { type: 'STRING' },
            },
            required: [
              'artAndRenderingStyle',
              'lineArtAndOutline',
              'colorPalette',
              'lightingAndShading',
              'textureAndMaterial',
              'characterDesign',
              'dimensionalityAndDepth',
              'animationCharacteristics',
            ],
          },
        },
        required: [
          'image_id',
          'usable',
          'primary_prediction',
          'confidence_score',
          'candidate_rankings',
          'visual_characteristics',
          'classification_explanation',
          'is_ambiguous',
          'style_profile',
        ],
      },
    },
  },
  required: ['results'],
};

const BLUEPRINT_MAIN_STORY_INFO_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    genre: { type: 'ARRAY', items: { type: 'STRING' } },
    subgenres: { type: 'ARRAY', items: { type: 'STRING' } },
    theme: { type: 'ARRAY', items: { type: 'STRING' } },
    premise: { type: 'STRING' },
    story_setting: { type: 'STRING' },
    tone: { type: 'STRING' },
    writing_style: { type: 'STRING', description: 'Literary prose style only; do not use this field for visual or cinematic art direction.' },
    art_visual_style: { type: 'STRING', description: 'Required concrete visual/cinematic art direction, separate from prose writing_style. Include medium/style and visual treatment.' },
    point_of_view: { type: 'STRING' },
    tense: { type: 'STRING' },
    language: { type: 'STRING' },
    target_audience: { type: 'STRING' },
  },
  required: [
    'title',
    'genre',
    'theme',
    'premise',
    'tone',
    'writing_style',
    'art_visual_style',
    'point_of_view',
    'language',
    'target_audience',
  ],
};

const BLUEPRINT_STORY_STRUCTURE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    opening_hook: { type: 'STRING' },
    inciting_incident: { type: 'STRING' },
    first_turning_point: { type: 'STRING' },
    rising_action: { type: 'STRING' },
    midpoint_shift: { type: 'STRING' },
    complications_escalation: { type: 'STRING' },
    crisis: { type: 'STRING' },
    dark_night_all_is_lost: { type: 'STRING' },
    climax: { type: 'STRING' },
    falling_action: { type: 'STRING' },
    resolution: { type: 'STRING' },
    ending_impact: { type: 'STRING' },
  },
  required: [
    'opening_hook',
    'inciting_incident',
    'first_turning_point',
    'rising_action',
    'midpoint_shift',
    'complications_escalation',
    'dark_night_all_is_lost',
    'climax',
    'falling_action',
    'resolution',
    'ending_impact',
  ],
};

const BLUEPRINT_CHARACTER_ARCH_LIST_SCHEMA: Record<string, unknown> = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      character_id: { type: 'STRING' },
      name: { type: 'STRING' },
      localized_name_my: { type: 'STRING' },
      role: { type: 'STRING' }, 
      background: { type: 'STRING' },
      personality: { type: 'STRING' },
      motivation_goal: { type: 'STRING' },
      strengths: { type: 'STRING' },
      weaknesses: { type: 'STRING' },
      internal_conflict: { type: 'STRING' },
      character_arc: { type: 'STRING' },
      status: { type: 'STRING' },
      relationships: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            target_character_id: { type: 'STRING' },
            target_name: { type: 'STRING' },
            dynamic: { type: 'STRING' },
          },
          required: ['target_character_id', 'target_name', 'dynamic'],
        },
      },
      visual_identity_notes: { type: 'STRING' },
    },
    required: [
      'character_id',
      'name',
      'role',
      'personality',
      'motivation_goal',
      'internal_conflict',
      'character_arc',
      'relationships',
      'visual_identity_notes',
    ],
  },
};

const BLUEPRINT_WORLD_BUILDING_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    setting_and_era: { type: 'STRING' },
    historical_period: { type: 'STRING' },
    geography: { type: 'STRING' },
    cultures: { type: 'STRING' },
    political_structures: { type: 'STRING' },
    technology_or_magic_rules: { type: 'STRING' },
    limitations_and_consequences: { type: 'STRING' },
    atmosphere_and_culture: { type: 'STRING' },
    locations: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          location_id: { type: 'STRING' },
          name: { type: 'STRING' },
          atmosphere: { type: 'STRING' },
          visual_details: { type: 'STRING' },
          story_significance: { type: 'STRING' },
        },
        required: ['location_id', 'name', 'atmosphere', 'visual_details', 'story_significance'],
      },
    },
    rules_and_constraints: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          rule_id: { type: 'STRING' },
          title: { type: 'STRING' },
          description: { type: 'STRING' },
          scope: { type: 'STRING' },
        },
        required: ['rule_id', 'title', 'description', 'scope'],
      },
    },
    important_objects: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          object_id: { type: 'STRING' },
          name: { type: 'STRING' },
          description: { type: 'STRING' },
          narrative_role: { type: 'STRING' },
        },
        required: ['object_id', 'name', 'description', 'narrative_role'],
      },
    },
  },
  required: [
    'setting_and_era',
    'locations',
    'rules_and_constraints',
    'atmosphere_and_culture',
    'important_objects',
  ],
};

const BLUEPRINT_PLOT_ARCH_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    central_conflict: { type: 'STRING' },
    main_plot: { type: 'STRING' },
    subplots: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          subplot_id: { type: 'STRING' },
          title: { type: 'STRING' },
          description: { type: 'STRING' },
          resolution_target: { type: 'STRING' },
        },
        required: ['subplot_id', 'title', 'description', 'resolution_target'],
      },
    },
    major_twists: { type: 'ARRAY', items: { type: 'STRING' } },
    foreshadowing_seeds: { type: 'ARRAY', items: { type: 'STRING' } },
    mystery_payoffs: { type: 'ARRAY', items: { type: 'STRING' } },
    unresolved_questions: { type: 'ARRAY', items: { type: 'STRING' } },
    planned_resolutions: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: [
    'central_conflict',
    'main_plot',
    'subplots',
    'major_twists',
    'foreshadowing_seeds',
    'mystery_payoffs',
  ],
};

const BLUEPRINT_ENDING_ARCH_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    ending_type: { type: 'STRING' },
    planned_ending: { type: 'STRING' },
    climax_payoff: { type: 'STRING' },
    final_character_states: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          character_id: { type: 'STRING' },
          character_name: { type: 'STRING' },
          final_state: { type: 'STRING' },
        },
        required: ['character_id', 'character_name', 'final_state'],
      },
    },
    final_emotional_resonance: { type: 'STRING' },
    final_scene_direction: { type: 'STRING' },
  },
  required: [
    'ending_type',
    'planned_ending',
    'climax_payoff',
    'final_character_states',
    'final_emotional_resonance',
  ],
};

export const SINGLE_CHAPTER_OUTLINE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    chapter_id: { type: 'STRING' },
    character_identities: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                character_id: { type: 'STRING' },
                character_name: { type: 'STRING' },
                localized_name_my: { type: 'STRING' },
              },
              required: ['character_id', 'character_name'],
            },
          },
    chapter_number: { type: 'INTEGER' }, 
    title: { type: 'STRING' },
    objective: { type: 'STRING' },
    key_turning_point: { type: 'STRING' },
    chapter_summary: { type: 'STRING' },
    purpose_in_story: { type: 'STRING' },
    key_events: { type: 'ARRAY', items: { type: 'STRING' } },
    important_scenes: { type: 'ARRAY', items: { type: 'STRING' } },
    characters_involved: { type: 'ARRAY', items: { type: 'STRING' } },
    location: { type: 'STRING' },
    locations_used: { type: 'ARRAY', items: { type: 'STRING' } },
    conflict: { type: 'STRING' },
    emotional_arc: { type: 'STRING' },
    new_information_revealed: { type: 'ARRAY', items: { type: 'STRING' } },
    foreshadowing: { type: 'ARRAY', items: { type: 'STRING' } },
    continuity_dependencies: { type: 'ARRAY', items: { type: 'STRING' } },
    ending_hook_or_transition: { type: 'STRING' },
    expected_connection_to_next: { type: 'STRING' },
    estimated_word_length: { type: 'INTEGER' },
  },
  required: [
    'chapter_id',
    'chapter_number',
    'title',
    'objective',
    'key_turning_point',
    'chapter_summary',
    'purpose_in_story',
    'key_events',
    'characters_involved',
    'locations_used',
    'emotional_arc',
    'ending_hook_or_transition',
  ],
};

export const FULL_STORY_BLUEPRINT_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    main_story_info: BLUEPRINT_MAIN_STORY_INFO_SCHEMA,
    story_structure: BLUEPRINT_STORY_STRUCTURE_SCHEMA,
    character_architecture: BLUEPRINT_CHARACTER_ARCH_LIST_SCHEMA,
    world_building: BLUEPRINT_WORLD_BUILDING_SCHEMA,
    plot_architecture: BLUEPRINT_PLOT_ARCH_SCHEMA,
    ending_architecture: BLUEPRINT_ENDING_ARCH_SCHEMA,
    chapter_outlines: {
      type: 'ARRAY',
      items: SINGLE_CHAPTER_OUTLINE_SCHEMA,
    },
  },
  required: [
    'main_story_info',
    'story_structure',
    'character_architecture',
    'world_building',
    'plot_architecture',
    'ending_architecture',
    'chapter_outlines',
  ],
};

export const MACRO_OUTLINE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    premise: { type: 'STRING' },
    beginning_arc: { type: 'STRING' },
    development_arc: { type: 'STRING' },
    climax_arc: { type: 'STRING' },
    planned_ending: { type: 'STRING' },
    central_conflict: { type: 'STRING' },
    character_architecture: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                character_id: { type: 'STRING' },
                character_name: { type: 'STRING' },
                localized_name_my: { type: 'STRING' },
              },
              required: ['character_id', 'character_name'],
            },
          },
    plot_threads: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          thread_id: { type: 'STRING' },
          title: { type: 'STRING' },
          description: { type: 'STRING' },
          planned_resolution: { type: 'STRING' },
        },
        required: ['thread_id', 'title', 'description', 'planned_resolution'],
      },
    },
    chapters: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          chapter_id: { type: 'STRING' },
          chapter_number: { type: 'INTEGER' },
          title: { type: 'STRING' },
          objective: { type: 'STRING' },
          chapter_summary: { type: 'STRING' },
          characters_involved: { type: 'ARRAY', items: { type: 'STRING' } },
          character_identities: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                character_id: { type: 'STRING' },
                character_name: { type: 'STRING' },
                localized_name_my: { type: 'STRING' },
              },
              required: ['character_id', 'character_name'],
            },
          }, 
          location: { type: 'STRING' },
          conflict: { type: 'STRING' },
          key_turning_point: { type: 'STRING' },
          ending_hook_or_transition: { type: 'STRING' },
          planned_parts: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                part_number: { type: 'INTEGER' },
                title: { type: 'STRING' },
                narrative_objective: { type: 'STRING' },
                expected_characters: { type: 'ARRAY', items: { type: 'STRING' } },
                location_id: { type: 'STRING', nullable: true },
              },
              required: ['part_number', 'title', 'narrative_objective', 'expected_characters'],
            },
          },
        },
        required: [
          'chapter_id',
          'chapter_number',
          'title',
          'objective',
          'chapter_summary',
          'characters_involved',
          'location',
          'conflict',
          'key_turning_point',
          'ending_hook_or_transition',
          'planned_parts',
        ],
      },
    },
  },
  required: [
    'title',
    'premise',
    'beginning_arc',
    'development_arc',
    'climax_arc',
    'planned_ending',
    'central_conflict',
    'plot_threads',
    'chapters',
  ],
};

export function getBlueprintSectionSchema(sectionKey: string): Record<string, unknown> {
  switch (sectionKey) {
    case 'main_story_info':
      return {
        type: 'OBJECT',
        properties: { section_value: BLUEPRINT_MAIN_STORY_INFO_SCHEMA },
        required: ['section_value'],
      };
    case 'story_structure':
      return {
        type: 'OBJECT',
        properties: { section_value: BLUEPRINT_STORY_STRUCTURE_SCHEMA },
        required: ['section_value'],
      };
    case 'character_architecture':
      return {
        type: 'OBJECT',
        properties: { section_value: BLUEPRINT_CHARACTER_ARCH_LIST_SCHEMA },
        required: ['section_value'],
      };
    case 'world_building':
      return {
        type: 'OBJECT',
        properties: { section_value: BLUEPRINT_WORLD_BUILDING_SCHEMA },
        required: ['section_value'],
      };
    case 'plot_architecture':
      return {
        type: 'OBJECT',
        properties: { section_value: BLUEPRINT_PLOT_ARCH_SCHEMA },
        required: ['section_value'],
      };
    case 'ending_architecture':
      return {
        type: 'OBJECT',
        properties: { section_value: BLUEPRINT_ENDING_ARCH_SCHEMA },
        required: ['section_value'],
      };
    case 'chapter_outlines':
    default:
      return {
        type: 'OBJECT',
        properties: {
          section_value: {
            type: 'ARRAY',
            items: SINGLE_CHAPTER_OUTLINE_SCHEMA,
          },
        },
        required: ['section_value'],
      };
  }
}

export const SINGLE_CHAPTER_PROSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    novel_text: { type: 'STRING' },
    chapter_summary: { type: 'STRING' },
    chapter_ending: { type: 'STRING' },
    continuity_issues: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          severity: { type: 'STRING' },
          category: { type: 'STRING' },
          description: { type: 'STRING' },
          suggested_fix: { type: 'STRING' },
        },
        required: ['severity', 'category', 'description', 'suggested_fix'],
      },
    },
    quality_report: {
      type: 'OBJECT',
      properties: {
        score: { type: 'INTEGER' },
        overall_result: { type: 'STRING' },
        strengths: { type: 'ARRAY', items: { type: 'STRING' } },
        weaknesses: { type: 'ARRAY', items: { type: 'STRING' } },
        required_corrections: { type: 'ARRAY', items: { type: 'STRING' } },
        optional_improvements: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: [
        'score',
        'overall_result',
        'strengths',
        'weaknesses',
        'required_corrections',
        'optional_improvements',
      ],
    },
    memory_update_proposal: {
      type: 'OBJECT',
      properties: {
        new_facts: { type: 'ARRAY', items: { type: 'STRING' } },
        character_changes: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              character_id: { type: 'STRING' },
              character_name: { type: 'STRING' },
              location_name: { type: 'STRING' },
              physical_condition: { type: 'STRING' },
              emotional_condition: { type: 'STRING' },
              new_knowledge: { type: 'ARRAY', items: { type: 'STRING' } },
              new_possessions: { type: 'ARRAY', items: { type: 'STRING' } },
              removed_possessions: { type: 'ARRAY', items: { type: 'STRING' } },
              clothing: { type: 'STRING' },
              visual_change_note: { type: 'STRING' },
            },
            required: [
              'character_id',
              'character_name',
              'location_name',
              'physical_condition',
              'emotional_condition',
              'new_knowledge',
              'new_possessions',
              'clothing',
              'visual_change_note',
            ],
          },
        },
        timeline_events: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              event_description: { type: 'STRING' },
              story_time: { type: 'STRING' },
              involved_characters: { type: 'ARRAY', items: { type: 'STRING' } },
            },
            required: ['event_description', 'story_time', 'involved_characters'],
          },
        },
        plot_thread_changes: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              action: { type: 'STRING' },
              title: { type: 'STRING' },
              description: { type: 'STRING' },
              planned_resolution: { type: 'STRING' },
            },
            required: ['action', 'title', 'description'],
          },
        },
        location_changes: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              location_id: { type: 'STRING' },
              name: { type: 'STRING' },
              atmosphere: { type: 'STRING' },
              visual_details: { type: 'STRING' },
            },
            required: ['name', 'atmosphere', 'visual_details'],
          },
        },
        object_changes: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              object_id: { type: 'STRING' },
              name: { type: 'STRING' },
              new_owner_id: { type: 'STRING' },
              new_location_id: { type: 'STRING' },
              note: { type: 'STRING' },
            },
            required: ['name', 'note'],
          },
        },
      },
      required: ['new_facts', 'character_changes', 'timeline_events', 'plot_thread_changes'],
    },
  },
  required: [
    'title',
    'novel_text',
    'chapter_summary',
    'chapter_ending',
    'continuity_issues',
    'quality_report',
    'memory_update_proposal',
  ],
};

