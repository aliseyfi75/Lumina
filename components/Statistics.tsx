import React, { useMemo } from 'react';
import { Flashcard, FlashcardStatus } from '../types';
import { CartesianGrid, Line, LineChart, BarChart, Bar, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from 'recharts';
import { Activity, Flame, BookOpen, Brain, CheckCircle, TrendingUp, Calendar, Target, Clock } from 'lucide-react';
import { format, subDays, startOfDay, eachDayOfInterval, differenceInDays } from 'date-fns';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { calculateStreakSummary } from '../utils/studyUtils';

function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs));
}

interface StatisticsProps {
    cards: Flashcard[];
    studyHistory: Record<string, number>;
    longestStreak: number;
}
export const Statistics: React.FC<StatisticsProps> = ({ cards, studyHistory, longestStreak }) => {
    const [activeChartTab, setActiveChartTab] = React.useState<'growth' | 'building' | 'remaining' | 'future'>('growth');
    const [timeframe, setTimeframe] = React.useState<'weekly' | 'monthly' | 'yearly'>('weekly');
    const [selectedHeatmapDay, setSelectedHeatmapDay] = React.useState<{ dateStr: string; count: number } | null>(null);
    const [isDark, setIsDark] = React.useState(() =>
        typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
    );

    React.useEffect(() => {
        const updateTheme = () => setIsDark(document.documentElement.classList.contains('dark'));
        updateTheme();
        const observer = new MutationObserver(updateTheme);
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
        return () => observer.disconnect();
    }, []);
    // Stats calculations
    const totalCards = cards.length;
    const newCount = cards.filter(c => c.status === FlashcardStatus.New).length;
    const learningCount = cards.filter(c => c.status === FlashcardStatus.Learning).length;
    const masteredCount = cards.filter(c => c.status === FlashcardStatus.Mastered).length;

    // Streak Calculation (respects Streak Freeze protection)
    const streakSummary = useMemo(() => calculateStreakSummary(studyHistory), [studyHistory]);
    const currentStreak = streakSummary.currentStreak;

    // Heatmap Data (Last 91 days - makes 13 weeks of 7 days)
    const heatmapDays = useMemo(() => {
        const today = startOfDay(new Date());
        const startDate = subDays(today, 90);
        const interval = eachDayOfInterval({ start: startDate, end: today });

        return interval.map(date => {
            const dateStr = format(date, 'yyyy-MM-dd');
            const count = studyHistory[dateStr] || 0;
            let level = 0;
            if (count > 0 && count <= 10) level = 1;
            else if (count > 10 && count <= 30) level = 2;
            else if (count > 30 && count <= 60) level = 3;
            else if (count > 60) level = 4;

            return {
                date,
                dateStr,
                count,
                level,
            };
        });
    }, [studyHistory]);

    const heatmapMonthLabels = useMemo(() => {
        const labels: Array<{ col: number; label: string }> = [];
        let lastMonth = '';
        for (let col = 0; col < 13; col++) {
            const firstDayOfCol = heatmapDays[col * 7];
            if (!firstDayOfCol) continue;
            const monthLabel = format(firstDayOfCol.date, 'MMM');
            if (monthLabel !== lastMonth) {
                labels.push({ col, label: monthLabel });
                lastMonth = monthLabel;
            }
        }
        return labels;
    }, [heatmapDays]);

    const heatmapWeekdayLabels = useMemo(() => {
        return Array.from({ length: 7 }, (_, rowIdx) => {
            const sample = heatmapDays[rowIdx];
            if (!sample) return '';
            const dayName = format(sample.date, 'EEE');
            // Show concise markers on alternate rows so labels never crowd
            return rowIdx === 1 || rowIdx === 3 || rowIdx === 5 ? dayName.charAt(0) : '';
        });
    }, [heatmapDays]);

    // Chart Data Generation
    const chartData = useMemo(() => {
        if (cards.length === 0) return { historical: [], future: [] };

        // Group cards by creation date
        const sortedCards = [...cards].sort((a, b) => a.createdAt - b.createdAt);
        const firstDate = startOfDay(new Date(sortedCards[0].createdAt));
        const today = startOfDay(new Date());

        let daysToSubtract;
        switch (timeframe) {
            case 'weekly': daysToSubtract = 7; break;
            case 'monthly': daysToSubtract = 30; break;
            case 'yearly': daysToSubtract = 365; break;
            default: daysToSubtract = 365;
        }

        const calculatedStartDate = subDays(today, daysToSubtract);
        // Start date should be the requested timeframe or the first card date, whichever is more recent.
        const startDate = differenceInDays(today, firstDate) > daysToSubtract ? calculatedStartDate : firstDate;

        const historyInterval = eachDayOfInterval({ start: startDate, end: today });

        let cumulativeTotal = 0;
        let cardIndex = 0;

        // Pre-compute total up to start date
        while (cardIndex < sortedCards.length && startOfDay(new Date(sortedCards[cardIndex].createdAt)) < startDate) {
            cumulativeTotal++;
            cardIndex++;
        }

        // Pre-bucket mastered dates once in O(N) instead of filtering all cards inside every day loop (O(365*N))
        const startDateMs = startDate.getTime();
        let cumulativeMastered = 0;
        const masteredByDayMs = new Map<number, number>();
        for (const c of cards) {
            if (c.status !== FlashcardStatus.Mastered) continue;
            const dayMs = startOfDay(new Date(c.lastReviewed || c.createdAt)).getTime();
            if (dayMs < startDateMs) {
                cumulativeMastered++;
            } else {
                masteredByDayMs.set(dayMs, (masteredByDayMs.get(dayMs) || 0) + 1);
            }
        }

        const historical = historyInterval.map(date => {
            // Update total created up to this date
            while (cardIndex < sortedCards.length && startOfDay(new Date(sortedCards[cardIndex].createdAt)) <= date) {
                cumulativeTotal++;
                cardIndex++;
            }

            cumulativeMastered += masteredByDayMs.get(date.getTime()) || 0;
            const remainingCount = Math.max(0, cumulativeTotal - cumulativeMastered);

            return {
                date: format(date, 'MMM dd, yyyy'),
                total: cumulativeTotal,
                mastered: cumulativeMastered,
                remaining: remainingCount
            };
        });

        // Future Reviews Histogram Data (Next 30 Days)
        const futureStartDate = today;
        const futureEndDate = subDays(today, -30); // 30 days into future
        const futureInterval = eachDayOfInterval({ start: futureStartDate, end: futureEndDate });

        const learningCards = cards.filter(c => c.status === FlashcardStatus.Learning);

        const future = futureInterval.map((date, index) => {
            let dueCount = 0;
            if (index === 0) {
                // First bucket (Today) includes anything due today or overdue
                dueCount = learningCards.filter(c => c.nextReviewDate && startOfDay(new Date(c.nextReviewDate)) <= date).length;
            } else {
                // Other buckets match exact day
                dueCount = learningCards.filter(c => c.nextReviewDate && startOfDay(new Date(c.nextReviewDate)).getTime() === date.getTime()).length;
            }

            return {
                date: format(date, 'MMM dd, yyyy'),
                reviews: dueCount
            };
        });

        return { historical, future };
    }, [cards, timeframe]);


    return (
        <div className="space-y-6 sm:space-y-8 animate-in fade-in duration-500 pb-20">
            <div className="flex flex-col md:flex-row gap-4 sm:gap-6 justify-between items-start md:items-end">
                <div>
                    <h1 className="text-2xl sm:text-3xl font-serif font-bold text-slate-900 dark:text-white">Statistics</h1>
                    <p className="text-slate-500 dark:text-slate-400 mt-1 text-sm sm:text-base">Track your learning progress and vocabulary growth</p>
                </div>

                <div className="w-full md:w-auto grid grid-cols-2 sm:flex items-stretch sm:items-center gap-3 sm:gap-4">
                    <div className="flex items-center gap-2.5 sm:gap-3 bg-white dark:bg-slate-800 px-3.5 sm:px-5 py-2.5 sm:py-3 rounded-2xl shadow-sm border border-amber-200 dark:border-amber-800/50 ring-1 ring-amber-100 dark:ring-amber-900/50 relative overflow-hidden">
                        <div className="absolute top-0 right-0 w-16 h-16 bg-gradient-to-br from-amber-400/20 to-transparent blur-xl"></div>
                        <div className="p-1.5 sm:p-2 bg-amber-100 dark:bg-amber-900/40 rounded-xl relative overflow-hidden group shrink-0">
                            <div className="absolute inset-0 bg-amber-300 opacity-0 group-hover:opacity-30 transition-opacity blur-md"></div>
                            <Target className="h-5 w-5 sm:h-6 sm:w-6 text-amber-500 relative z-10" />
                        </div>
                        <div className="relative z-10 min-w-0">
                            <p className="text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400 truncate">Longest Streak</p>
                            <p className="text-xl sm:text-2xl font-bold text-amber-600 leading-tight">{longestStreak} <span className="text-xs sm:text-base font-medium text-amber-400">{longestStreak === 1 ? 'Day' : 'Days'}</span></p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2.5 sm:gap-3 bg-white dark:bg-slate-800 px-3.5 sm:px-5 py-2.5 sm:py-3 rounded-2xl shadow-sm border border-orange-200 dark:border-orange-800/50 ring-1 ring-orange-100 dark:ring-orange-900/50 relative overflow-hidden">
                        <div className="absolute top-0 right-0 w-16 h-16 bg-gradient-to-br from-orange-400/20 to-transparent blur-xl"></div>
                        <div className="p-1.5 sm:p-2 bg-orange-100 dark:bg-orange-900/40 rounded-xl relative overflow-hidden group shrink-0">
                            <div className="absolute inset-0 bg-orange-300 opacity-0 group-hover:opacity-30 transition-opacity blur-md"></div>
                            <Flame className="h-5 w-5 sm:h-6 sm:w-6 text-orange-500 relative z-10" />
                        </div>
                        <div className="relative z-10 min-w-0">
                            <p className="text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400 truncate">Current Streak</p>
                            <p className="text-xl sm:text-2xl font-bold text-orange-600 leading-tight">{currentStreak} <span className="text-xs sm:text-base font-medium text-orange-400">{currentStreak === 1 ? 'Day' : 'Days'}</span></p>
                        </div>
                    </div>
                </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
                <div className="bg-blue-50 dark:bg-blue-900/20 p-3.5 sm:p-5 rounded-2xl border border-blue-100 dark:border-blue-800/40 shadow-sm flex items-center gap-3 sm:gap-4 hover:shadow-md transition-shadow">
                    <div className="p-2.5 sm:p-3 bg-blue-100 dark:bg-blue-900/40 rounded-xl text-blue-600 dark:text-blue-400 shrink-0"><BookOpen className="h-5 w-5 sm:h-6 sm:w-6" /></div>
                    <div className="min-w-0">
                        <p className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white leading-tight">{totalCards}</p>
                        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-medium truncate">Total Cards</p>
                    </div>
                </div>
                <div className="bg-indigo-50 dark:bg-indigo-900/20 p-3.5 sm:p-5 rounded-2xl border border-indigo-100 dark:border-indigo-800/40 shadow-sm flex items-center gap-3 sm:gap-4 hover:shadow-md transition-shadow">
                    <div className="p-2.5 sm:p-3 bg-indigo-100 dark:bg-indigo-900/40 rounded-xl text-indigo-600 dark:text-indigo-400 shrink-0"><Activity className="h-5 w-5 sm:h-6 sm:w-6" /></div>
                    <div className="min-w-0">
                        <p className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white leading-tight">{newCount}</p>
                        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-medium truncate">New</p>
                    </div>
                </div>
                <div className="bg-amber-50 dark:bg-amber-900/20 p-3.5 sm:p-5 rounded-2xl border border-amber-100 dark:border-amber-800/40 shadow-sm flex items-center gap-3 sm:gap-4 hover:shadow-md transition-shadow">
                    <div className="p-2.5 sm:p-3 bg-amber-100 dark:bg-amber-900/40 rounded-xl text-amber-600 dark:text-amber-400 shrink-0"><Brain className="h-5 w-5 sm:h-6 sm:w-6" /></div>
                    <div className="min-w-0">
                        <p className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white leading-tight">{learningCount}</p>
                        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-medium truncate">Learning</p>
                    </div>
                </div>
                <div className="bg-emerald-50 dark:bg-emerald-900/20 p-3.5 sm:p-5 rounded-2xl border border-emerald-100 dark:border-emerald-800/40 shadow-sm flex items-center gap-3 sm:gap-4 hover:shadow-md transition-shadow">
                    <div className="p-2.5 sm:p-3 bg-emerald-100 dark:bg-emerald-900/40 rounded-xl text-emerald-600 dark:text-emerald-400 shrink-0"><CheckCircle className="h-5 w-5 sm:h-6 sm:w-6" /></div>
                    <div className="min-w-0">
                        <p className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white leading-tight">{masteredCount}</p>
                        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-medium truncate">Mastered</p>
                    </div>
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 sm:gap-8">
                <div className="lg:col-span-2 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm p-4 sm:p-6 flex flex-col hover:border-brand-200 transition-colors">
                    <div className="flex items-center justify-between mb-6 flex-wrap gap-3 sm:gap-4">
                        <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
                            <TrendingUp className="h-5 w-5 text-brand-500" />
                            Progress Charts
                        </h2>

                        <div
                            data-testid="progress-chart-tabs"
                            className="w-full sm:w-auto grid grid-cols-4 sm:flex sm:items-center gap-1 bg-slate-100 dark:bg-slate-700 p-1 rounded-xl"
                        >
                            <button
                                type="button"
                                onClick={() => setActiveChartTab('growth')}
                                className={cn("px-1.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium rounded-lg transition-colors text-center whitespace-nowrap truncate", activeChartTab === 'growth' ? "bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm" : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200")}
                            >
                                Mastered
                            </button>
                            <button
                                type="button"
                                onClick={() => setActiveChartTab('building')}
                                className={cn("px-1.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium rounded-lg transition-colors text-center whitespace-nowrap truncate", activeChartTab === 'building' ? "bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm" : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200")}
                            >
                                Total Built
                            </button>
                            <button
                                type="button"
                                onClick={() => setActiveChartTab('remaining')}
                                className={cn("px-1.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium rounded-lg transition-colors text-center whitespace-nowrap truncate", activeChartTab === 'remaining' ? "bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm" : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200")}
                            >
                                Remaining
                            </button>
                            <button
                                type="button"
                                onClick={() => setActiveChartTab('future')}
                                className={cn("px-1.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium rounded-lg transition-colors flex items-center justify-center gap-1 whitespace-nowrap truncate", activeChartTab === 'future' ? "bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-400 shadow-sm border border-brand-100 dark:border-brand-800" : "text-slate-500 dark:text-slate-400 hover:text-brand-600 hover:bg-brand-50/50")}
                            >
                                <Clock className="h-3 w-3 shrink-0 hidden sm:inline" />
                                Reminders
                            </button>
                        </div>
                    </div>

                    {activeChartTab === 'future' ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-4 px-1">
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                Scheduled spaced-repetition reviews for <span className="font-semibold text-amber-600 dark:text-amber-400">Learning</span> cards
                            </p>
                            {newCount > 0 && (
                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 border border-indigo-100 dark:border-indigo-800/50">
                                    + {newCount} New {newCount === 1 ? 'card' : 'cards'} ready anytime
                                </span>
                            )}
                        </div>
                    ) : (
                        <div className="flex justify-end mb-4">
                            <div className="flex items-center gap-1 bg-slate-50 dark:bg-slate-700 p-1 rounded-lg border border-slate-200 dark:border-slate-600">
                                <button
                                    type="button"
                                    onClick={() => setTimeframe('weekly')}
                                    className={cn("px-3 py-1.5 text-xs font-medium rounded-md transition-colors", timeframe === 'weekly' ? "bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm border border-slate-200 dark:border-slate-500" : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200")}
                                >
                                    1W
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setTimeframe('monthly')}
                                    className={cn("px-3 py-1.5 text-xs font-medium rounded-md transition-colors", timeframe === 'monthly' ? "bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm border border-slate-200 dark:border-slate-500" : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200")}
                                >
                                    1M
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setTimeframe('yearly')}
                                    className={cn("px-3 py-1.5 text-xs font-medium rounded-md transition-colors", timeframe === 'yearly' ? "bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm border border-slate-200 dark:border-slate-500" : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200")}
                                >
                                    1Y
                                </button>
                            </div>
                        </div>
                    )}

                    <div className="flex-1 w-full min-h-[300px]">
                        {chartData.historical.length > 0 ? (
                            <ResponsiveContainer width="100%" height="100%">
                                {activeChartTab === 'future' ? (
                                    <BarChart data={chartData.future} margin={{ top: 5, right: 20, bottom: 5, left: 0 }}>
                                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={isDark ? '#334155' : '#e2e8f0'} />
                                        <XAxis
                                            dataKey="date"
                                            axisLine={false}
                                            tickLine={false}
                                            tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 12 }}
                                            dy={10}
                                            minTickGap={20}
                                        />
                                        <YAxis
                                            allowDecimals={false}
                                            axisLine={false}
                                            tickLine={false}
                                            tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 12 }}
                                        />
                                        <Tooltip
                                            contentStyle={{
                                                borderRadius: '12px',
                                                border: isDark ? '1px solid #334155' : 'none',
                                                backgroundColor: isDark ? '#1e293b' : '#ffffff',
                                                color: isDark ? '#f8fafc' : '#0f172a',
                                                boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
                                            }}
                                            cursor={{ fill: isDark ? '#334155' : '#f1f5f9' }}
                                            labelStyle={{ color: isDark ? '#f8fafc' : '#0f172a', fontWeight: 'bold', marginBottom: '4px' }}
                                        />
                                        <Bar dataKey="reviews" name="# words" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                                    </BarChart>
                                ) : (
                                    <LineChart data={chartData.historical} margin={{ top: 5, right: 20, bottom: 5, left: 0 }}>
                                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={isDark ? '#334155' : '#e2e8f0'} />
                                        <XAxis
                                            dataKey="date"
                                            axisLine={false}
                                            tickLine={false}
                                            tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 12 }}
                                            dy={10}
                                            minTickGap={30}
                                        />
                                        <YAxis
                                            allowDecimals={false}
                                            axisLine={false}
                                            tickLine={false}
                                            tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 12 }}
                                        />
                                        <Tooltip
                                            contentStyle={{
                                                borderRadius: '12px',
                                                border: isDark ? '1px solid #334155' : 'none',
                                                backgroundColor: isDark ? '#1e293b' : '#ffffff',
                                                color: isDark ? '#f8fafc' : '#0f172a',
                                                boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
                                            }}
                                            cursor={{ stroke: isDark ? '#475569' : '#cbd5e1', strokeWidth: 2, strokeDasharray: '4 4' }}
                                            labelStyle={{ color: isDark ? '#f8fafc' : '#0f172a', fontWeight: 'bold', marginBottom: '4px' }}
                                        />
                                        <Legend wrapperStyle={{ paddingTop: '20px' }} iconType="circle" />

                                        {activeChartTab === 'growth' && (
                                            <Line
                                                name="Mastered Words"
                                                type="monotone"
                                                dataKey="mastered"
                                                stroke="#10b981"
                                                strokeWidth={3}
                                                dot={false}
                                                activeDot={{ r: 6, fill: '#10b981', stroke: '#fff', strokeWidth: 2 }}
                                                animationDuration={1500}
                                            />
                                        )}
                                        {activeChartTab === 'building' && (
                                            <Line
                                                name="Total Vocabulary"
                                                type="monotone"
                                                dataKey="total"
                                                stroke="#3b82f6"
                                                strokeWidth={3}
                                                dot={false}
                                                activeDot={{ r: 6, fill: '#3b82f6', stroke: '#fff', strokeWidth: 2 }}
                                                animationDuration={1500}
                                            />
                                        )}
                                        {activeChartTab === 'remaining' && (
                                            <Line
                                                name="Remaining to Master"
                                                type="monotone"
                                                dataKey="remaining"
                                                stroke="#f43f5e"
                                                strokeWidth={3}
                                                dot={false}
                                                activeDot={{ r: 6, fill: '#f43f5e', stroke: '#fff', strokeWidth: 2 }}
                                                animationDuration={1500}
                                            />
                                        )}
                                    </LineChart>
                                )}
                            </ResponsiveContainer>
                        ) : (
                            <div className="h-full w-full flex items-center justify-center text-slate-400 dark:text-slate-500 font-medium">
                                Start adding cards to see your growth
                            </div>
                        )}
                    </div>
                </div>

                <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm p-6 flex flex-col hover:border-brand-200 transition-colors">
                    <div className="flex items-center justify-between mb-6">
                        <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
                            <Calendar className="h-5 w-5 text-brand-500" />
                            Activity (Last 90 Days)
                        </h2>
                    </div>

                    <div className="flex-1 flex flex-col justify-center gap-6">
                        <div className="bg-slate-50/50 dark:bg-slate-900/50 p-3.5 sm:p-4 justify-center items-center flex flex-col rounded-xl border border-slate-100 dark:border-slate-700 overflow-x-auto">
                            <div className="w-full max-w-[340px] space-y-1.5">
                                {/* Month labels aligned to the 13 week columns */}
                                <div
                                    data-testid="heatmap-month-labels"
                                    className="grid pl-5 gap-[3px] text-[10px] font-semibold text-slate-400 dark:text-slate-500"
                                    style={{ gridTemplateColumns: 'repeat(13, minmax(0, 1fr))' }}
                                >
                                    {Array.from({ length: 13 }, (_, col) => {
                                        const found = heatmapMonthLabels.find(m => m.col === col);
                                        return (
                                            <span key={col} className="truncate leading-none">
                                                {found ? found.label : ''}
                                            </span>
                                        );
                                    })}
                                </div>

                                <div className="flex items-stretch gap-1.5">
                                    {/* Weekday labels aligned to the 7 rows */}
                                    <div
                                        data-testid="heatmap-weekday-labels"
                                        className="grid gap-[3px] text-[9px] font-semibold text-slate-400 dark:text-slate-500 w-3.5 shrink-0 text-right pr-0.5"
                                        style={{ gridTemplateRows: 'repeat(7, minmax(0, 1fr))' }}
                                        aria-hidden="true"
                                    >
                                        {heatmapWeekdayLabels.map((lbl, idx) => (
                                            <span key={idx} className="flex items-center justify-end leading-none">
                                                {lbl}
                                            </span>
                                        ))}
                                    </div>

                                    <div
                                        className="grid gap-[3px] flex-1"
                                        style={{
                                            gridAutoFlow: 'column',
                                            gridTemplateRows: 'repeat(7, minmax(0, 1fr))',
                                            gridTemplateColumns: 'repeat(13, minmax(0, 1fr))',
                                            aspectRatio: '13 / 7',
                                        }}
                                    >
                                        {heatmapDays.map((day) => {
                                            const label = `${day.dateStr}: ${day.count} interaction${day.count === 1 ? '' : 's'}`;
                                            const isSelected = selectedHeatmapDay?.dateStr === day.dateStr;
                                            return (
                                                <button
                                                    key={day.dateStr}
                                                    type="button"
                                                    title={label}
                                                    aria-label={label}
                                                    aria-pressed={isSelected}
                                                    onClick={() => setSelectedHeatmapDay({ dateStr: day.dateStr, count: day.count })}
                                                    onFocus={() => setSelectedHeatmapDay({ dateStr: day.dateStr, count: day.count })}
                                                    className={cn(
                                                        "w-full h-full rounded-[3px] transition-colors duration-200 hover:ring-2 focus:outline-none focus:ring-2 ring-slate-400 dark:ring-slate-300 ring-offset-1 dark:ring-offset-slate-900 cursor-pointer",
                                                        isSelected && "ring-2 ring-brand-500 dark:ring-brand-400",
                                                        day.level === 0 && "bg-slate-200 dark:bg-slate-700",
                                                        day.level === 1 && "bg-brand-200 dark:bg-brand-900/60",
                                                        day.level === 2 && "bg-brand-300 dark:bg-brand-700",
                                                        day.level === 3 && "bg-brand-500",
                                                        day.level === 4 && "bg-brand-700 dark:bg-brand-400"
                                                    )}
                                                />
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div
                            role="status"
                            aria-live="polite"
                            data-testid="heatmap-selected-day"
                            className="text-xs text-center font-medium text-slate-600 dark:text-slate-300 min-h-[1.25rem]"
                        >
                            {selectedHeatmapDay ? (
                                <span>
                                    <span className="font-semibold text-slate-900 dark:text-white">{selectedHeatmapDay.dateStr}</span>
                                    {' · '}
                                    {selectedHeatmapDay.count} {selectedHeatmapDay.count === 1 ? 'review' : 'reviews'}
                                </span>
                            ) : (
                                <span className="text-slate-400 dark:text-slate-500">Tap any square to inspect daily activity</span>
                            )}
                        </div>

                        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-medium px-2">
                            <span>Less</span>
                            <div className="flex gap-1.5">
                                <div className="w-3.5 h-3.5 rounded-[3px] bg-slate-200 dark:bg-slate-700" />
                                <div className="w-3.5 h-3.5 rounded-[3px] bg-brand-200 dark:bg-brand-900/60" />
                                <div className="w-3.5 h-3.5 rounded-[3px] bg-brand-300 dark:bg-brand-700" />
                                <div className="w-3.5 h-3.5 rounded-[3px] bg-brand-500" />
                                <div className="w-3.5 h-3.5 rounded-[3px] bg-brand-700 dark:bg-brand-400" />
                            </div>
                            <span>More</span>
                        </div>

                        <div className="mt-auto bg-brand-50 dark:bg-brand-900/20 rounded-xl p-4 border border-brand-100 dark:border-brand-800/40">
                            <p className="text-sm text-brand-800 dark:text-brand-300 font-medium text-center">
                                Consistency is key. Studying a few cards every day helps build long-term retention.
                            </p>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};
