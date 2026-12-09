export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snacks';

export interface MacroGoals {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  /** mg per day; older saved goals have none, see sodiumGoalOf() */
  sodium?: number;
  /** grams of sugar per day; see sugarGoalOf() */
  sugar?: number;
}

export interface FoodEntry {
  id: string;
  name: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  /** mg; entries logged before sodium tracking have none */
  sodium?: number;
  /** grams of sugar */
  sugar?: number;
  mealType: MealType;
  date: string; // 'YYYY-MM-DD'
  createdAt: number;
}

export interface FastingSession {
  id: string;
  startTime: number; // Unix ms
  endTime: number | null; // null = active
  targetHours?: number;
  /** The day's factors at the time the fast ended, for summaries */
  factors?: DayFactors;
}

/** Per-day inputs that shift the fasting phase timeline. */
export interface DayFactors {
  sleepHours: number | null; // null = not entered
  hydration: 'low' | 'normal' | 'high';
  caffeine: boolean;
}

export interface FastingPhase {
  id: string;
  label: string;
  description: string;
  minHours: number;
  maxHours: number;
  color: string;
  bgColor: string;
}

export interface WeightEntry {
  id: string;
  weight: number; // in kg or lbs depending on user pref
  unit: 'kg' | 'lbs';
  date: string; // 'YYYY-MM-DD'
  note?: string;
  createdAt: number;
}

export interface WeightGoal {
  targetWeight: number;
  unit: 'kg' | 'lbs';
  targetDate: string; // 'YYYY-MM-DD'
  startWeight: number;
  startDate: string; // 'YYYY-MM-DD'
}

export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'active' | 'very_active';

export interface UserProfile {
  gender: 'male' | 'female';
  age: number;
  heightCm: number;
  activityLevel: ActivityLevel;
}

/** One blood pressure reading. */
export interface BloodPressureEntry {
  id: string;
  /** mmHg, the top number */
  systolic: number;
  /** mmHg, the bottom number */
  diastolic: number;
  /** beats per minute */
  pulse?: number;
  date: string; // 'YYYY-MM-DD'
  time: string; // 'HH:mm'
  note?: string;
  createdAt: number;
}

export interface ExerciseEntry {
  id: string;
  name: string;
  calories: number; // calories burned
  durationMin: number;
  date: string; // 'YYYY-MM-DD'
  note?: string;
  createdAt: number;
}

export type AiModel = 'claude-opus-5' | 'claude-haiku-4-5';

export type AiLanguage = 'auto' | 'th' | 'en';

/** Where AI requests go: Anthropic directly, or a Claude deployment on Microsoft (Azure) Foundry. */
export type AiProvider = 'anthropic' | 'foundry';

export interface AiSettings {
  /** Anthropic API key (the key for the 'anthropic' provider) */
  apiKey: string;
  /**
   * The Claude model. With the Foundry provider this is the model the
   * deployment runs, so the app knows what it supports; requests are
   * addressed to `foundryDeployment`.
   */
  model: AiModel;
  language: AiLanguage;
  /** Absent in older saved settings, which means 'anthropic' */
  provider?: AiProvider;
  /** Foundry resource name or URL, e.g. "my-resource" or "https://my-resource.services.ai.azure.com/anthropic" */
  foundryEndpoint?: string;
  /** Name of the model deployment in Foundry (it can differ from the model id) */
  foundryDeployment?: string;
  foundryApiKey?: string;
}

export interface ParsedFoodItem {
  name: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  /** mg */
  sodium?: number;
  /** grams */
  sugar?: number;
  mealType: MealType;
}

export interface DailyDigestCache {
  dateKey: string;
  content: string;
  model: string;
  generatedAt: number;
}

export interface FastPlanCache {
  dateKey: string;
  targetHours: number;
  reason: string;
  generatedAt: number;
}

export interface ChatMessageRecord {
  role: 'user' | 'assistant';
  content: string;
  /** Short descriptions of what the assistant did for this turn (tool calls), shown as chips */
  actions?: string[];
  /** Data URL of a photo the user sent; kept for this session only, never persisted */
  image?: string;
}

export interface WorkoutSet {
  id: string;
  weightKg: number;
  reps: number;
  completed: boolean;
}

export interface WorkoutExercise {
  id: string;
  name: string;
  sets: WorkoutSet[];
}

export interface WorkoutSession {
  id: string;
  name: string;
  date: string; // 'YYYY-MM-DD' of start
  startTime: number; // Unix ms
  endTime: number | null; // null = active
  exercises: WorkoutExercise[];
  note?: string;
  restTimerEndsAt?: number | null; // Unix ms — persisted so the timer survives navigation/reload
  templateId?: string;
}

export interface WorkoutTemplateExercise {
  name: string;
  numSets: number;
  lastWeightKg?: number;
  lastReps?: number;
}

export interface WorkoutTemplate {
  id: string;
  name: string;
  exercises: WorkoutTemplateExercise[];
  createdAt: number;
}

export interface WorkoutPlanExercise {
  name: string;
  sets: number;
  targetWeightKg: number;
  targetReps: number;
}

export interface LiftTarget {
  name: string;
  targetWeightKg: number;
}

export interface TrainingGoal {
  targetLifts: LiftTarget[];
  preferredDays: number[]; // 0 = Sunday .. 6 = Saturday
  sessionMinutes: number;
}

export interface WeeklyPlanDay {
  date: string; // 'YYYY-MM-DD'
  type: 'workout' | 'rest';
  name?: string;
  exercises?: WorkoutPlanExercise[];
  note?: string;
}

export interface WeeklyPlanCache {
  startDate: string; // 'YYYY-MM-DD'
  days: WeeklyPlanDay[];
  reason: string;
  generatedAt: number;
}

/** Which experience the app shows: everything, or a simplified Thai-language set for adults. */
export type AppMode = 'standard' | 'adult';

/** Time of day a medicine is taken. */
export type MedSlot = 'morning' | 'noon' | 'evening' | 'bedtime';

export type MealRelation = 'before' | 'after' | 'none';

export interface Medication {
  id: string;
  name: string;
  /** Free text, e.g. "1 เม็ด" */
  dosage?: string;
  slots: MedSlot[];
  mealRelation: MealRelation;
  note?: string;
  /** 'YYYY-MM-DD'; the medicine appears on the schedule from this day on */
  startDate: string;
  createdAt: number;
}

/** When to remind about each time of day ('HH:mm'), if reminders are on at all. */
export interface MedReminderSettings {
  enabled: boolean;
  times: Record<MedSlot, string>;
}

/** One dose that was taken: a medicine, on a day, at a slot. */
export interface MedicationLog {
  id: string;
  medicationId: string;
  date: string; // 'YYYY-MM-DD'
  slot: MedSlot;
  takenAt: number; // Unix ms
}

export interface GamificationData {
  checkIns: string[]; // 'YYYY-MM-DD', sorted, deduped
  seenAchievements: string[]; // achievement ids already celebrated
}

export interface AppState {
  foodEntries: FoodEntry[];
  fastingSessions: FastingSession[];
  weightEntries: WeightEntry[];
  exerciseEntries: ExerciseEntry[];
  bloodPressureEntries: BloodPressureEntry[];
  workoutSessions: WorkoutSession[];
  workoutTemplates: WorkoutTemplate[];
  medications: Medication[];
  medicationLogs: MedicationLog[];
  medReminders: MedReminderSettings;
  activeWorkoutId: string | null;
  activeFastingId: string | null;
  selectedDate: string;
  theme: 'light' | 'dark' | 'system';
  appMode: AppMode;
  goals: MacroGoals;
  weightGoal: WeightGoal | null;
  userProfile: UserProfile | null;
  aiSettings: AiSettings;
  trainingGoal: TrainingGoal | null;
  gamification: GamificationData;
  /** Fasting factors by 'YYYY-MM-DD', so they survive navigation and reloads */
  fastingFactors: Record<string, DayFactors>;
  /** True once IndexedDB has been read; persistence waits for this so a cold start can't overwrite newer data. */
  hydrated: boolean;
}

/** Profile, goals and targets carried in a backup file (never AI settings). */
export interface ImportedSettings {
  userProfile?: UserProfile | null;
  goals?: MacroGoals;
  weightGoal?: WeightGoal | null;
  trainingGoal?: TrainingGoal | null;
}

export interface ImportPayload {
  foodEntries: FoodEntry[];
  fastingSessions: FastingSession[];
  weightEntries?: WeightEntry[];
  exerciseEntries?: ExerciseEntry[];
  bloodPressureEntries?: BloodPressureEntry[];
  workoutSessions?: WorkoutSession[];
  workoutTemplates?: WorkoutTemplate[];
  medications?: Medication[];
  medicationLogs?: MedicationLog[];
  gamification?: GamificationData;
  settings?: ImportedSettings;
  /** replace = the backup becomes the data; merge = union by id, backup wins on conflict */
  mode?: 'replace' | 'merge';
}

export type AppAction =
  | { type: 'ADD_FOOD'; payload: Omit<FoodEntry, 'id' | 'createdAt'> }
  | { type: 'EDIT_FOOD'; payload: FoodEntry }
  | { type: 'DELETE_FOOD'; payload: { id: string } }
  | { type: 'START_FAST'; payload?: { targetHours?: number } }
  | { type: 'STOP_FAST'; payload?: { factors?: DayFactors } }
  | { type: 'RESTORE_FAST'; payload: FastingSession }
  | { type: 'RESTORE_FOOD'; payload: FoodEntry }
  | { type: 'RESTORE_WEIGHT'; payload: WeightEntry }
  | { type: 'RESTORE_EXERCISE'; payload: ExerciseEntry }
  | { type: 'SET_FASTING_FACTORS'; payload: { date: string; factors: DayFactors } }
  | { type: 'DELETE_FAST'; payload: { id: string } }
  | { type: 'EDIT_FAST'; payload: { id: string; startTime: number; endTime: number | null } }
  | { type: 'ADD_WEIGHT'; payload: Omit<WeightEntry, 'id' | 'createdAt'> }
  | { type: 'EDIT_WEIGHT'; payload: WeightEntry }
  | { type: 'DELETE_WEIGHT'; payload: { id: string } }
  | { type: 'ADD_EXERCISE'; payload: Omit<ExerciseEntry, 'id' | 'createdAt'> }
  | { type: 'EDIT_EXERCISE'; payload: ExerciseEntry }
  | { type: 'DELETE_EXERCISE'; payload: { id: string } }
  | { type: 'ADD_BP'; payload: Omit<BloodPressureEntry, 'id' | 'createdAt'> }
  | { type: 'EDIT_BP'; payload: BloodPressureEntry }
  | { type: 'DELETE_BP'; payload: { id: string } }
  | { type: 'RESTORE_BP'; payload: BloodPressureEntry }
  | { type: 'SET_SELECTED_DATE'; payload: string }
  | { type: 'SET_THEME'; payload: 'light' | 'dark' | 'system' }
  | { type: 'SET_APP_MODE'; payload: AppMode }
  | { type: 'SET_MED_REMINDERS'; payload: MedReminderSettings }
  | { type: 'ADD_MEDICATION'; payload: Omit<Medication, 'id' | 'createdAt'> }
  | { type: 'EDIT_MEDICATION'; payload: Medication }
  | { type: 'DELETE_MEDICATION'; payload: { id: string } }
  | { type: 'RESTORE_MEDICATION'; payload: { medication: Medication; logs: MedicationLog[] } }
  | { type: 'TOGGLE_MEDICATION_TAKEN'; payload: { medicationId: string; date: string; slot: MedSlot } }
  | { type: 'SET_GOALS'; payload: MacroGoals }
  | { type: 'SET_WEIGHT_GOAL'; payload: WeightGoal | null }
  | { type: 'SET_USER_PROFILE'; payload: UserProfile | null }
  | { type: 'SET_AI_SETTINGS'; payload: AiSettings }
  | { type: 'SET_TRAINING_GOAL'; payload: TrainingGoal | null }
  | { type: 'START_WORKOUT'; payload?: { name?: string; exercises?: WorkoutExercise[]; templateId?: string } }
  | { type: 'UPDATE_WORKOUT'; payload: WorkoutSession }
  | { type: 'FINISH_WORKOUT'; payload: { id: string; endTime: number } }
  | { type: 'CANCEL_WORKOUT'; payload: { id: string } }
  | { type: 'DELETE_WORKOUT'; payload: { id: string } }
  | { type: 'SAVE_TEMPLATE'; payload: Omit<WorkoutTemplate, 'id' | 'createdAt'> }
  | { type: 'DELETE_TEMPLATE'; payload: { id: string } }
  | { type: 'DAILY_CHECK_IN' }
  | { type: 'MARK_ACHIEVEMENTS_SEEN'; payload: { ids: string[] } }
  | { type: 'IMPORT_DATA'; payload: ImportPayload }
  | { type: 'APPLY_REMOTE'; payload: Partial<AppState> }
  | { type: 'HYDRATE'; payload: AppState };
