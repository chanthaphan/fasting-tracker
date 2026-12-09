import { useNavigate } from 'react-router-dom';
import { PageShell } from '../layout/page-shell';
import { useAppState } from '../../context/use-app-state';
import { useFastingTimer } from '../../hooks/use-fasting-timer';
import { sumMacros, sodiumGoalOf, sugarGoalOf } from '../../utils/macro-calc';
import { todayKey, formatDuration } from '../../utils/date-utils';
import { useTheme } from '../../hooks/use-theme';
import { Settings, Plus, Moon, Sun, Monitor, Weight, TrendingDown, TrendingUp, Minus, Target, User, Flame, Sparkles, Bell, BellOff, Pill, HeartPulse } from 'lucide-react';
import { useNotificationsPref, notificationsSupported } from '../../utils/notify';
import { exportData, parseImportFile, type ImportSummary } from '../../utils/export-import';
import { ImportBackupModal } from './import-backup-modal';
import type { ImportPayload } from '../../types';
import { GoalsModal } from './goals-modal';
import { ProfileModal } from './profile-modal';
import { AiSettingsModal } from '../ai/ai-settings-modal';
import { DailyDigestCard } from './daily-digest-card';
import { ProgressCard } from '../progress/progress-card';
import { getTDEE } from '../../utils/tdee-calc';
import { lastNDays, dailyTotals, dailyFastingHours } from '../../utils/chart-data';
import { DailyBars } from '../charts/daily-bars';
import { Sparkline } from '../charts/sparkline';
import { InstallBanner } from '../layout/install-banner';
import { DashboardSkeleton } from './dashboard-skeleton';
import { ModeSwitch } from '../settings/mode-switch';
import { convertWeight } from '../../utils/units';
import { dosesForDay, doseProgress } from '../../utils/medication';
import { sortBpNewestFirst, classifyBp, BP_STYLE } from '../../utils/blood-pressure';
import { BpCategoryChip } from '../blood-pressure/bp-category-chip';
import { useT } from '../../i18n';
import { IS_ARTIFACT } from '../../utils/artifact';
import { CloudStatus } from '../settings/cloud-status';
import { useRef, useMemo, useState, useEffect } from 'react';

export function DashboardPage() {
  const { state, dispatch } = useAppState();
  const { t, fmtDate } = useT();
  const { isActive, elapsedMs, currentPhase, startFast } = useFastingTimer();
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);
  const [goalsOpen, setGoalsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const [notifyOn, setNotifyOn] = useNotificationsPref();
  const [pendingImport, setPendingImport] = useState<{ payload: ImportPayload; summary: ImportSummary } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const todayEntries = state.foodEntries.filter((e) => e.date === todayKey());
  const totals = sumMacros(todayEntries);
  const { goals } = state;
  const maxCal = Math.max(goals.calories, 1);

  const sortedWeights = useMemo(
    () => [...state.weightEntries].sort((a, b) => b.createdAt - a.createdAt),
    [state.weightEntries]
  );
  const latestWeight = sortedWeights[0] ?? null;
  const previousWeight = sortedWeights[1] ?? null;
  const weightDiff =
    latestWeight && previousWeight
      ? latestWeight.weight - convertWeight(previousWeight.weight, previousWeight.unit, latestWeight.unit)
      : null;

  // Today's exercise
  const todayExercise = useMemo(
    () => state.exerciseEntries
      .filter((e) => e.date === todayKey())
      .reduce((sum, e) => sum + e.calories, 0),
    [state.exerciseEntries]
  );

  // TDEE estimation
  const latestWeightKg = latestWeight
    ? (latestWeight.unit === 'lbs' ? latestWeight.weight * 0.453592 : latestWeight.weight)
    : null;

  const tdeeResult = useMemo(
    () => getTDEE(state.userProfile, latestWeightKg, state.foodEntries, state.exerciseEntries, state.weightEntries),
    [state.userProfile, latestWeightKg, state.foodEntries, state.exerciseEntries, state.weightEntries]
  );

  // Net calories = food intake - exercise burned
  const netCalories = totals.calories - todayExercise;

  // Last 7 days for the mini charts
  const week = useMemo(() => lastNDays(7), []);
  const weekCalories = useMemo(() => dailyTotals(state.foodEntries, week, (e) => e.calories), [state.foodEntries, week]);
  const weekFasting = useMemo(() => dailyFastingHours(state.fastingSessions, week), [state.fastingSessions, week]);
  const fastingTarget = useMemo(() => {
    const latest = [...state.fastingSessions].sort((a, b) => b.startTime - a.startTime)[0];
    return latest?.targetHours ?? 16;
  }, [state.fastingSessions]);
  const weightSpark = useMemo(() => {
    const unit = latestWeight?.unit ?? 'kg';
    return [...state.weightEntries]
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-30)
      .map((w) => convertWeight(w.weight, w.unit, unit));
  }, [state.weightEntries, latestWeight?.unit]);

  // Pills due today and the latest blood pressure, for the health cards
  const today = todayKey();
  const pillProgress = useMemo(
    () => doseProgress(dosesForDay(state.medications, state.medicationLogs, today)),
    [state.medications, state.medicationLogs, today]
  );
  const latestBp = useMemo(() => sortBpNewestFirst(state.bloodPressureEntries)[0] ?? null, [state.bloodPressureEntries]);

  // Close the settings menu on outside tap or Escape
  useEffect(() => {
    if (!menuOpen) return;
    const onPointer = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setImportError(null);
    try {
      setPendingImport(await parseImportFile(file));
    } catch (err) {
      setPendingImport(null);
      setImportError(
        err instanceof SyntaxError
          ? "That file isn't a valid backup (it's not JSON)."
          : err instanceof Error ? err.message : 'Invalid backup file'
      );
    }
  };

  const confirmImport = async (mode: 'replace' | 'merge') => {
    if (!pendingImport) return;
    if (mode === 'replace' && !(await exportData())) return; // safety net before anything is overwritten
    dispatch({ type: 'IMPORT_DATA', payload: { ...pendingImport.payload, mode } });
    setPendingImport(null);
  };

  return (
    <PageShell
      title="Dashboard"
      action={
        <button
          onClick={() => setMenuOpen((o) => !o)}
          aria-label="Settings"
          aria-expanded={menuOpen}
          aria-controls="settings-menu"
          className="p-2 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800"
        >
          <Settings size={20} className="text-gray-500" />
        </button>
      }
    >
      {/* Settings dropdown */}
      {menuOpen && (
      <div id="settings-menu" ref={menuRef} className="mb-4 p-3 bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800">
        <p className="text-xs font-semibold text-gray-400 mb-2">Theme</p>
        <div className="flex gap-2 mb-3">
          {([
            { v: 'light' as const, icon: Sun, label: 'Light' },
            { v: 'dark' as const, icon: Moon, label: 'Dark' },
            { v: 'system' as const, icon: Monitor, label: 'System' },
          ]).map(({ v, icon: Icon, label }) => (
            <button
              key={v}
              onClick={() => setTheme(v)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                theme === v
                  ? 'bg-brand-500 text-white'
                  : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400'
              }`}
            >
              <Icon size={14} />
              {label}
            </button>
          ))}
        </div>
        <div className="mb-3">
          <ModeSwitch />
        </div>
        <p className="text-xs font-semibold text-gray-400 mb-2">Settings</p>
        <div className="flex gap-2 mb-3">
          <button
            onClick={() => setGoalsOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 dark:bg-gray-800 rounded-lg text-xs font-medium"
          >
            <Target size={14} />
            Daily Goals
          </button>
          <button
            onClick={() => setProfileOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 dark:bg-gray-800 rounded-lg text-xs font-medium"
          >
            <User size={14} />
            Body Profile
          </button>
          {!IS_ARTIFACT && (
            <button
              onClick={() => setAiOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 dark:bg-gray-800 rounded-lg text-xs font-medium"
            >
              <Sparkles size={14} />
              AI Assistant
            </button>
          )}
        </div>
        <p className="text-xs font-semibold text-gray-400 mb-2">Data</p>
        <div className="flex gap-2">
          <button onClick={exportData} className="px-3 py-1.5 bg-gray-100 dark:bg-gray-800 rounded-lg text-xs font-medium">
            Export Backup
          </button>
          <button onClick={() => fileRef.current?.click()} className="px-3 py-1.5 bg-gray-100 dark:bg-gray-800 rounded-lg text-xs font-medium">
            Import Backup
          </button>
          <input ref={fileRef} type="file" accept=".json" className="hidden" onChange={handleImport} />
        </div>
        {IS_ARTIFACT && <div className="mt-3"><CloudStatus /></div>}
        {notificationsSupported() && (
          <>
            <p className="text-xs font-semibold text-gray-400 mb-2 mt-3">Alerts</p>
            <button
              onClick={() => { void setNotifyOn(!notifyOn); }}
              role="switch"
              aria-checked={notifyOn}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                notifyOn ? 'bg-brand-500 text-white' : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400'
              }`}
            >
              {notifyOn ? <Bell size={14} /> : <BellOff size={14} />}
              {notifyOn ? 'Notifications on' : 'Notifications off'}
            </button>
            <p className="text-[10px] text-gray-400 mt-1">Rest timer over and fast target reached. The phone buzzes either way.</p>
          </>
        )}
      </div>
      )}

      <InstallBanner />

      {!state.hydrated ? <DashboardSkeleton /> : (
      <>
      {/* Cards flow in two columns once the viewport is wide enough (landscape phones, tablets) */}
      <div className="md:grid md:grid-cols-2 md:gap-x-3 md:items-start">
      {/* AI daily check-in */}
      <DailyDigestCard />

      {/* Gamification: avatar, level, daily check-in */}
      <ProgressCard />

      {/* Calorie card */}
      <div className="bg-white dark:bg-gray-900 rounded-2xl p-4 mb-3 border border-gray-100 dark:border-gray-800">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-gray-500 dark:text-gray-400">Today's Calories</h2>
          <span className="text-2xl font-bold text-brand-600 dark:text-brand-400">{totals.calories} <span className="text-sm font-normal text-gray-400">/ {goals.calories}</span></span>
        </div>
        <div className="w-full h-3 bg-gray-100 dark:bg-gray-800 rounded-full overflow-hidden mb-3">
          <div
            className="h-full bg-brand-500 rounded-full transition-all duration-500"
            style={{ width: `${Math.min((totals.calories / maxCal) * 100, 100)}%` }}
          />
        </div>
        <div className="grid grid-cols-3 gap-3">
          <MacroPill label="Protein" value={totals.protein} goal={goals.protein} color="bg-blue-500" />
          <MacroPill label="Carbs" value={totals.carbs} goal={goals.carbs} color="bg-amber-500" />
          <MacroPill label="Fat" value={totals.fat} goal={goals.fat} color="bg-rose-500" />
        </div>
        <LimitBar total={totals.sodium} goal={sodiumGoalOf(goals)} label="Sodium" unit="mg" overLabel="Over goal" />
        <LimitBar total={totals.sugar} goal={sugarGoalOf(goals)} label="Sugar" unit="g" overLabel="Over goal" tone="purple" />
        {/* Net calories line */}
        {todayExercise > 0 && (
          <div className="mt-3 pt-3 border-t border-gray-100 dark:border-gray-800 flex items-center justify-between text-sm">
            <span className="text-gray-400 flex items-center gap-1">
              <Flame size={14} className="text-orange-500" />
              Burned {todayExercise} cal
            </span>
            <span className="font-semibold text-gray-600 dark:text-gray-300">
              Net: {netCalories} cal
            </span>
          </div>
        )}
      </div>

      {/* This week: calories eaten and hours fasted, side by side */}
      <div className="bg-white dark:bg-gray-900 rounded-2xl p-4 mb-3 border border-gray-100 dark:border-gray-800 md:col-span-2">
        <h2 className="text-sm font-semibold text-gray-500 dark:text-gray-400 mb-2">This Week</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <p className="text-xs text-gray-400 mb-1">Calories eaten</p>
            <DailyBars
              slots={week}
              series={[{ name: 'Calories', fill: 'fill-brand-600 dark:fill-brand-400' }]}
              values={[weekCalories]}
              unit="kcal"
              goal={{ value: goals.calories, label: `Goal ${goals.calories.toLocaleString()}` }}
              emphasisKey={todayKey()}
              ariaLabel="Calories eaten per day over the last 7 days"
              tableCaption="Show values"
            />
          </div>
          <div>
            <p className="text-xs text-gray-400 mb-1">Hours fasted</p>
            <DailyBars
              slots={week}
              series={[{ name: 'Fasting', fill: 'fill-indigo-500 dark:fill-indigo-400' }]}
              values={[weekFasting]}
              unit="h"
              goal={{ value: fastingTarget, label: `Target ${fastingTarget}h` }}
              emphasisKey={todayKey()}
              ariaLabel="Hours fasted per day over the last 7 days"
              tableCaption="Show values"
            />
          </div>
        </div>
      </div>

      {/* TDEE card */}
      {tdeeResult && (
        <div className="bg-white dark:bg-gray-900 rounded-2xl p-4 mb-3 border border-gray-100 dark:border-gray-800">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-sm font-semibold text-gray-500 dark:text-gray-400">Estimated TDEE</h2>
            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
              tdeeResult.method === 'data'
                ? tdeeResult.confidence === 'high'
                  ? 'bg-green-50 dark:bg-green-900/20 text-green-600 dark:text-green-400'
                  : tdeeResult.confidence === 'medium'
                    ? 'bg-amber-50 dark:bg-amber-900/20 text-amber-600 dark:text-amber-400'
                    : 'bg-gray-100 dark:bg-gray-800 text-gray-500'
                : 'bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400'
            }`}>
              {tdeeResult.method === 'data' ? `From data (${tdeeResult.confidence})` : 'Formula estimate'}
            </span>
          </div>
          <div className="flex items-end gap-2">
            <span className="text-2xl font-bold text-purple-600 dark:text-purple-400">{tdeeResult.tdee}</span>
            <span className="text-sm text-gray-500 mb-0.5">cal/day</span>
          </div>
          {tdeeResult.method === 'data' && tdeeResult.daysUsed && (
            <p className="text-xs text-gray-400 mt-1">Based on {tdeeResult.daysUsed} days of food & weight data</p>
          )}
          {tdeeResult.method === 'formula' && (
            <p className="text-xs text-gray-400 mt-1">
              Based on Mifflin-St Jeor equation · <button onClick={() => setProfileOpen(true)} className="text-brand-500 underline">Edit profile</button>
            </p>
          )}
          {/* Deficit/surplus indicator */}
          {totals.calories > 0 && (
            <div className="mt-2 pt-2 border-t border-gray-100 dark:border-gray-800">
              {(() => {
                const effective = netCalories;
                const diff = effective - tdeeResult.tdee;
                const isDeficit = diff < 0;
                return (
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-gray-400">Today's balance</span>
                    <span className={`font-semibold ${isDeficit ? 'text-green-500' : 'text-red-400'}`}>
                      {diff > 0 ? '+' : ''}{diff} cal ({isDeficit ? 'deficit' : 'surplus'})
                    </span>
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {/* No TDEE - prompt to set up */}
      {!tdeeResult && (
        <button
          onClick={() => setProfileOpen(true)}
          className="w-full bg-white dark:bg-gray-900 rounded-2xl p-4 mb-3 border border-dashed border-gray-200 dark:border-gray-700 text-left hover:border-brand-300 dark:hover:border-brand-700 transition-colors"
        >
          <h2 className="text-sm font-semibold text-gray-500 dark:text-gray-400">Estimated TDEE</h2>
          <p className="text-xs text-gray-400 mt-1">Set up your body profile to see your estimated daily calorie expenditure</p>
        </button>
      )}

      {/* Fasting status card */}
      <div className="bg-white dark:bg-gray-900 rounded-2xl p-4 mb-3 border border-gray-100 dark:border-gray-800">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-sm font-semibold text-gray-500 dark:text-gray-400">Fasting Status</h2>
          {!isActive && (
            <button
              onClick={() => { startFast(); navigate('/fasting'); }}
              className="flex items-center gap-1 text-xs font-medium text-brand-600 dark:text-brand-400"
            >
              Start fast
            </button>
          )}
        </div>
        {isActive && currentPhase ? (
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-full flex items-center justify-center"
              style={{ backgroundColor: currentPhase.bgColor }}
            >
              <div className="w-4 h-4 rounded-full" style={{ backgroundColor: currentPhase.color }} />
            </div>
            <div>
              <p className="font-semibold text-sm">{currentPhase.label}</p>
              <p className="text-xs text-gray-500 font-mono">{formatDuration(elapsedMs)}</p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-gray-400">You're not currently fasting</p>
        )}
      </div>

      {/* Weight card */}
      <button
        type="button"
        onClick={() => navigate('/weight')}
        aria-label={latestWeight ? `Weight ${latestWeight.weight} ${latestWeight.unit}, open weight log` : 'Log your weight'}
        className="w-full text-left bg-white dark:bg-gray-900 rounded-2xl p-4 mb-3 border border-gray-100 dark:border-gray-800 cursor-pointer hover:border-brand-200 dark:hover:border-brand-800 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-gray-500 dark:text-gray-400">Weight</h2>
          <Weight size={16} className="text-gray-400" />
        </div>
        {latestWeight ? (
          <div className="flex items-end gap-2 mt-2">
            <span className="text-2xl font-bold text-brand-600 dark:text-brand-400">{latestWeight.weight}</span>
            <span className="text-sm text-gray-500 mb-0.5">{latestWeight.unit}</span>
            {weightDiff !== null && (
              <span className={`flex items-center gap-0.5 text-xs font-medium mb-0.5 ${
                weightDiff < 0 ? 'text-green-500' : weightDiff > 0 ? 'text-red-400' : 'text-gray-400'
              }`}>
                {weightDiff < 0 ? <TrendingDown size={12} /> : weightDiff > 0 ? <TrendingUp size={12} /> : <Minus size={12} />}
                {weightDiff > 0 ? '+' : ''}{weightDiff.toFixed(1)}
              </span>
            )}
            <span className="ml-auto">
              <Sparkline
                values={weightSpark}
                reference={state.weightGoal ? convertWeight(state.weightGoal.targetWeight, state.weightGoal.unit, latestWeight.unit) : null}
                ariaLabel="Weight trend over the last 30 entries"
              />
            </span>
          </div>
        ) : (
          <p className="text-sm text-gray-400 mt-2">Tap to log your weight</p>
        )}
      </button>

      {/* Pills today */}
      <button
        type="button"
        onClick={() => navigate('/medicine')}
        className="w-full text-left bg-white dark:bg-gray-900 rounded-2xl p-4 mb-3 border border-gray-100 dark:border-gray-800 cursor-pointer hover:border-brand-200 dark:hover:border-brand-800 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-gray-500 dark:text-gray-400">{t('health.pillsToday')}</h2>
          <Pill size={16} className="text-gray-400" />
        </div>
        {state.medications.length === 0 ? (
          <p className="text-sm text-gray-400 mt-2">{t('health.pillsNone')}</p>
        ) : pillProgress.total === 0 ? (
          <p className="text-sm text-gray-400 mt-2">{t('health.pillsNothing')}</p>
        ) : (
          <>
            <p className={`text-sm font-semibold mt-2 ${pillProgress.taken === pillProgress.total ? 'text-green-600 dark:text-green-400' : 'text-gray-600 dark:text-gray-300'}`}>
              {pillProgress.taken === pillProgress.total ? t('health.pillsAllDone') : t('health.pillsProgress', pillProgress)}
            </p>
            <div className="w-full h-1.5 bg-gray-100 dark:bg-gray-800 rounded-full mt-2 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${pillProgress.taken === pillProgress.total ? 'bg-green-500' : 'bg-brand-500'}`}
                style={{ width: `${(pillProgress.taken / pillProgress.total) * 100}%` }}
              />
            </div>
          </>
        )}
      </button>

      {/* Blood pressure */}
      <button
        type="button"
        onClick={() => navigate('/blood-pressure')}
        aria-label={latestBp ? `${t('health.bpCard')} ${latestBp.systolic}/${latestBp.diastolic}` : t('health.bpNone')}
        className="w-full text-left bg-white dark:bg-gray-900 rounded-2xl p-4 mb-3 border border-gray-100 dark:border-gray-800 cursor-pointer hover:border-brand-200 dark:hover:border-brand-800 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-gray-500 dark:text-gray-400">{t('health.bpCard')}</h2>
          <HeartPulse size={16} className="text-gray-400" />
        </div>
        {latestBp ? (
          <div className="flex items-end gap-2 mt-2">
            <span className={`text-2xl font-bold tabular-nums ${BP_STYLE[classifyBp(latestBp.systolic, latestBp.diastolic)].text}`}>
              {latestBp.systolic}/{latestBp.diastolic}
            </span>
            <span className="text-sm text-gray-500 mb-0.5">{t('bp.unit')}</span>
            <span className="ml-auto flex flex-col items-end gap-0.5">
              <BpCategoryChip systolic={latestBp.systolic} diastolic={latestBp.diastolic} />
              <span className="text-[11px] text-gray-400">{fmtDate(latestBp.date, 'dayMonth')}</span>
            </span>
          </div>
        ) : (
          <p className="text-sm text-gray-400 mt-2">{t('health.bpNone')}</p>
        )}
      </button>

      {/* Quick add */}
      <button
        onClick={() => navigate('/food')}
        className="w-full md:col-span-2 flex items-center justify-center gap-2 py-3 bg-brand-50 dark:bg-brand-900/20 text-brand-600 dark:text-brand-400 font-semibold rounded-2xl hover:bg-brand-100 dark:hover:bg-brand-900/30 transition-colors"
      >
        <Plus size={18} />
        Log Food
      </button>
      </div>
      </>
      )}

      <GoalsModal
        open={goalsOpen}
        onClose={() => setGoalsOpen(false)}
        onSave={(g) => dispatch({ type: 'SET_GOALS', payload: g })}
        currentGoals={goals}
      />

      <ProfileModal
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        onSave={(p) => dispatch({ type: 'SET_USER_PROFILE', payload: p })}
        currentProfile={state.userProfile}
      />

      <AiSettingsModal open={aiOpen} onClose={() => setAiOpen(false)} />

      <ImportBackupModal
        open={pendingImport !== null || importError !== null}
        summary={pendingImport?.summary ?? null}
        error={importError}
        onClose={() => { setPendingImport(null); setImportError(null); }}
        onConfirm={confirmImport}
      />
    </PageShell>
  );
}

/** A nutrient against its daily limit (sodium, sugar); turns red past it because more is the problem, not less. */
export function LimitBar({ total, goal, label, unit, overLabel, tone = 'teal' }: { total: number; goal: number; label: string; unit: string; overLabel: string; tone?: 'teal' | 'purple' }) {
  const over = total > goal;
  const ok = tone === 'purple' ? { text: 'text-purple-600 dark:text-purple-400', bar: 'bg-purple-500' } : { text: 'text-teal-600 dark:text-teal-400', bar: 'bg-teal-500' };
  return (
    <div className="mt-3 pt-3 border-t border-gray-100 dark:border-gray-800">
      <div className="flex flex-wrap items-center justify-between gap-x-3 text-xs text-gray-500 dark:text-gray-400">
        <span>{label}: <b className={over ? 'text-red-500' : ok.text}>{total.toLocaleString()}</b> / {goal.toLocaleString()} {unit}</span>
        {over && <span className="text-red-500 font-medium">{overLabel}</span>}
      </div>
      <div className="w-full h-1.5 bg-gray-100 dark:bg-gray-800 rounded-full mt-1 overflow-hidden">
        <div className={`h-full rounded-full transition-all duration-500 ${over ? 'bg-red-500' : ok.bar}`} style={{ width: `${Math.min((total / Math.max(goal, 1)) * 100, 100)}%` }} />
      </div>
    </div>
  );
}

function MacroPill({ label, value, goal, color }: { label: string; value: number; goal: number; color: string }) {
  const pct = goal > 0 ? Math.min((value / goal) * 100, 100) : 0;
  return (
    <div className="text-center">
      <div className="w-full h-1.5 bg-gray-100 dark:bg-gray-800 rounded-full mb-1 overflow-hidden">
        <div className={`h-full ${color} rounded-full transition-all duration-500`} style={{ width: `${pct}%` }} />
      </div>
      <p className="text-lg font-bold">{value}<span className="text-xs font-normal text-gray-400">/{goal}g</span></p>
      <p className="text-xs text-gray-400">{label}</p>
    </div>
  );
}
