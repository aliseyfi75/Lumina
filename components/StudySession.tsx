import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Flashcard, FlashcardStatus, LocalizedTranslations, MeaningLanguagePreference } from '../types';
import { RotateCw, CheckCircle, ArrowLeft, Volume2, MoveUp, MoveLeft, MoveRight, XCircle, ArrowRight, ListChecks, Undo2, RefreshCw, Lightbulb, BookOpen, PenLine, Headphones } from 'lucide-react';
import Confetti from 'react-confetti';
import { useWindowSize } from 'react-use';
import { motion, useMotionValue, useTransform, PanInfo, AnimatePresence } from 'framer-motion';
import { useLocation } from 'react-router-dom';
import { playAudio } from '../utils/audio';
import { getDueCards, sortStudySessionCards, isBookFlashcard, getCardComplexityLevel, isHardestCard, buildClozePrompt, isValidClozeAnswer } from '../utils/studyUtils';
import { parseTagHierarchy, getCardBookInfo, getCardBookInfoForBook } from '../utils/tagUtils';
import { useCardFlip3D } from '../utils/cardFlip';
import { getAdaptiveWordHeadingClass } from '../utils/deviceScale';
import { resolveMeaningDisplay } from '../utils/languageUtils';
import { MeaningDisplay } from './MeaningDisplay';
import { SessionMode } from './SessionConfigModal';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';

function getLearnedNextIntervalLabel(repetition: number = 0): string {
  switch (repetition) {
    case 0:
      return '1 day';
    case 1:
      return '7 days';
    case 2:
      return '14 days';
    case 3:
      return '30 days';
    default:
      return 'Master!';
  }
}

const FALLBACK_DISTRACTOR_ITEMS: Array<{
  englishText: string;
  translations: LocalizedTranslations;
}> = [
  {
    englishText: 'Lasting for a very short time; fleeting or transitory.',
    translations: { fa: 'زودگذر، ناپایدار — ماندگار برای مدت بسیار کوتاه' },
  },
  {
    englishText: 'Showing great attention to detail; very careful and precise.',
    translations: { fa: 'دقیق، موشکاف — دارای توجه زیاد به جزئیات و بسیار دقیق' },
  },
  {
    englishText: 'Present, appearing, or found everywhere at the same time.',
    translations: { fa: 'همه‌جاحاضر، فراگیر — حاضر یا یافت‌شده در همه‌جا در یک زمان' },
  },
  {
    englishText: 'Fluent or persuasive in speaking or writing.',
    translations: { fa: 'شیوا، بلیغ — روان و اثرگذار در سخن گفتن یا نوشتن' },
  },
  {
    englishText: 'Open to more than one interpretation; not having one obvious meaning.',
    translations: { fa: 'مبهم، دوپهلو — دارای بیش از یک برداشت و بدون معنای آشکار واحد' },
  },
];

interface QuizOptionItem {
  key: string;
  englishText: string;
  translations?: LocalizedTranslations;
  isCorrect: boolean;
}

interface ReviewHistoryItem {
  index: number;
  previousCard: Flashcard;
  quality: number;
}

interface StudySessionProps {
  cards: Flashcard[];
  isDataLoaded?: boolean;
  onReviewCard: (id: string, quality: number, options?: { skipActivity?: boolean }) => void;
  onRestoreCard?: (previousCard: Flashcard) => void;
  onSessionComplete: () => void;
  onExit: () => void;
  onExitToDashboard?: () => void;
  languagePreference?: MeaningLanguagePreference;
}

export const StudySession: React.FC<StudySessionProps> = ({
  cards,
  isDataLoaded = true,
  onReviewCard,
  onRestoreCard,
  onSessionComplete,
  onExit,
  onExitToDashboard,
  languagePreference = 'en',
}) => {
  const prefersReducedMotion = usePrefersReducedMotion();
  const [queue, setQueue] = useState<Flashcard[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [showBookHint, setShowBookHint] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  const [selectedQuizOption, setSelectedQuizOption] = useState<string | null>(null);
  const [clozeInput, setClozeInput] = useState('');
  const [clozeResult, setClozeResult] = useState<'correct' | 'incorrect' | null>(null);
  const [clozeHintCount, setClozeHintCount] = useState(0);
  const [reviewHistory, setReviewHistory] = useState<ReviewHistoryItem[]>([]);

  const isAdvancingRef = useRef(false);
  const advanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { width, height } = useWindowSize();
  const [showConfetti, setShowConfetti] = useState(false);
  const [actionToast, setActionToast] = useState<{ message: string; colorClass: string; bgColorClass: string } | null>(null);

  useEffect(() => {
    return () => {
      if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const location = useLocation();
  const sessionConfig = location.state?.sessionConfig as {
    mode: SessionMode;
    count?: number;
    tag?: string;
    chapters?: string[];
    onlyHardest?: boolean;
  } | undefined;
  const isQuizMode = sessionConfig?.mode === 'quiz';
  const isClozeMode = sessionConfig?.mode === 'cloze';
  const isListeningMode = sessionConfig?.mode === 'listening';

  useEffect(() => {
    if (isInitialized) return;
    if (cards.length === 0) {
      if (isDataLoaded) {
        setQueue([]);
        setIsInitialized(true);
      }
      return;
    }

    const allDueCards = getDueCards(cards);
    let dueCards = allDueCards;

    if (sessionConfig?.tag) {
      const parsed = parseTagHierarchy(sessionConfig.tag);
      if (parsed.folder === 'Books' && parsed.bookTitle) {
        const effectiveChapters =
          sessionConfig.chapters && sessionConfig.chapters.length > 0
            ? sessionConfig.chapters
            : parsed.chapter
              ? [parsed.chapter]
              : [];
        dueCards = allDueCards.filter(c => {
          const info = getCardBookInfoForBook(c, parsed.bookTitle!);
          if (!info) return false;
          if (effectiveChapters.length > 0) {
            return Boolean(info.chapter && effectiveChapters.includes(info.chapter));
          }
          return true;
        });
      } else {
        dueCards = allDueCards.filter(c => c.tags?.some(t => t.trim() === sessionConfig.tag));
      }
    }

    if (sessionConfig?.onlyHardest) {
      dueCards = dueCards.filter(isHardestCard);
    }

    if (sessionConfig?.mode === 'cloze') {
      const withSentence = dueCards.filter(c => buildClozePrompt(c.word, c.example).hasSentenceMatch);
      if (withSentence.length > 0) {
        dueCards = withSentence;
      }
    }

    const isBookSession = Boolean(
      (sessionConfig?.tag && /^(?:book\s*:|books\s*\/|__folder:Books__)/i.test(sessionConfig.tag.trim())) ||
      dueCards.some(c => isBookFlashcard(c) || c.complexityLevel !== undefined)
    );

    const sortedCards = sortStudySessionCards(dueCards, { isBookSession });

    const studySet =
      sessionConfig?.mode && sessionConfig.mode !== 'full' && sessionConfig.count
        ? sortedCards.slice(0, sessionConfig.count)
        : sortedCards;

    setQueue(studySet);
    setIsInitialized(true);
    // Snapshot the queue once cards have loaded so in-session status updates do not reshuffle the queue.
  }, [cards, isDataLoaded, isInitialized, sessionConfig]);

  const queuedCard = queue[currentIndex];
  const currentCard = useMemo(() => {
    if (!queuedCard) return undefined;
    const liveCard = cards.find(c => c.id === queuedCard.id);
    return liveCard ? { ...queuedCard, translations: liveCard.translations } : queuedCard;
  }, [queuedCard, cards]);

  // Auto-play pronunciation on each new card in Listening Recall mode
  useEffect(() => {
    if (!isListeningMode || !currentCard || isFlipped) return;
    try {
      playAudio(currentCard.word, currentCard.audio);
    } catch {
      // ignore autoplay blocks
    }
  }, [isListeningMode, currentCard?.id]);

  const clozePrompt = useMemo(
    () => (currentCard && isClozeMode ? buildClozePrompt(currentCard.word, currentCard.example) : null),
    [currentCard, isClozeMode]
  );

  const activeSessionBookTitle = useMemo(() => {
    if (!sessionConfig?.tag) return null;
    const parsed = parseTagHierarchy(sessionConfig.tag);
    return parsed.folder === 'Books' && parsed.bookTitle ? parsed.bookTitle : null;
  }, [sessionConfig]);

  const currentCardBookInfo = useMemo(() => {
    if (!currentCard) return null;
    if (activeSessionBookTitle) {
      const matched = getCardBookInfoForBook(currentCard, activeSessionBookTitle);
      if (matched) return matched;
    }
    return getCardBookInfo(currentCard);
  }, [currentCard, activeSessionBookTitle]);

  // Determine if the current card comes from a Book dock and has a real sentence from the book
  const bookSourceTitle = useMemo(() => {
    if (!currentCard?.example?.trim()) return null;
    if (currentCardBookInfo?.bookTitle) return currentCardBookInfo.bookTitle;
    const bookTag = currentCard.tags?.find(t => /^book\s*:/i.test(t.trim()));
    if (!bookTag) return null;
    return bookTag.replace(/^book\s*:\s*/i, '').trim() || 'Book';
  }, [currentCard, currentCardBookInfo]);

  const currentCardChapter = useMemo(() => {
    return currentCardBookInfo?.chapter || null;
  }, [currentCardBookInfo]);

  const currentCardComplexity = useMemo(() => {
    if (!currentCard) return null;
    if (!isBookFlashcard(currentCard) && !currentCard.complexityLevel) return null;
    return getCardComplexityLevel(currentCard);
  }, [currentCard]);

  const renderHighlightedBookSentence = useCallback((sentence: string, targetWord: string) => {
    const cleanWord = targetWord.trim();
    if (!cleanWord) return <>“{sentence}”</>;
    const escaped = cleanWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(${escaped}[a-zA-Z]*)`, 'gi');
    const parts = sentence.split(regex);
    return (
      <>
        “
        {parts.map((part, i) =>
          part.toLowerCase().startsWith(cleanWord.toLowerCase()) ? (
            <mark
              key={i}
              className="bg-amber-200/80 dark:bg-amber-500/30 text-amber-950 dark:text-amber-200 font-bold px-1 rounded not-italic"
            >
              {part}
            </mark>
          ) : (
            <React.Fragment key={i}>{part}</React.Fragment>
          )
        )}
        ”
      </>
    );
  }, []);

  // Build 4 deterministic multiple-choice options for the current quiz card (preferring same partOfSpeech distractors)
  const quizOptions = useMemo<QuizOptionItem[]>(() => {
    if (!currentCard || !isQuizMode) return [];
    const correct = currentCard.mainDefinition.trim();
    const targetPos = (currentCard.partOfSpeech || '').trim().toLowerCase();
    const seenDefs = new Set<string>([correct]);
    const samePosCandidates: Array<{ englishText: string; translations?: LocalizedTranslations }> = [];
    const otherPosCandidates: Array<{ englishText: string; translations?: LocalizedTranslations }> = [];

    for (const c of cards) {
      if (c.id === currentCard.id) continue;
      const trimmed = c.mainDefinition.trim();
      if (!trimmed || seenDefs.has(trimmed)) continue;
      seenDefs.add(trimmed);
      const item = {
        englishText: trimmed,
        translations: c.translations,
      };
      if (targetPos && (c.partOfSpeech || '').trim().toLowerCase() === targetPos) {
        samePosCandidates.push(item);
      } else {
        otherPosCandidates.push(item);
      }
    }

    // Deterministic pseudo-random shuffle seeded by card id + currentIndex
    const hashStr = (str: string) => {
      let h = 2166136261 ^ currentIndex;
      for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return h >>> 0;
    };

    const sortedSamePos = [...samePosCandidates].sort(
      (a, b) => hashStr(currentCard.id + a.englishText) - hashStr(currentCard.id + b.englishText)
    );
    const sortedOtherPos = [...otherPosCandidates].sort(
      (a, b) => hashStr(currentCard.id + a.englishText) - hashStr(currentCard.id + b.englishText)
    );
    const prioritizedDeckDistractors = [...sortedSamePos, ...sortedOtherPos];
    const fallbackNeeded = Math.max(0, 3 - prioritizedDeckDistractors.length);
    const chosenDeckDistractors = prioritizedDeckDistractors.slice(0, 3);
    const chosenDeckTexts = new Set(chosenDeckDistractors.map(d => d.englishText));
    const fallbackDistractors = FALLBACK_DISTRACTOR_ITEMS.filter(
      d => d.englishText !== correct && !chosenDeckTexts.has(d.englishText)
    ).slice(0, fallbackNeeded);

    const allOptions: QuizOptionItem[] = [
      {
        key: correct,
        englishText: correct,
        translations: currentCard.translations,
        isCorrect: true,
      },
      ...chosenDeckDistractors.map(d => ({
        key: d.englishText,
        englishText: d.englishText,
        translations: d.translations,
        isCorrect: false,
      })),
      ...fallbackDistractors.map(d => ({
        key: d.englishText,
        englishText: d.englishText,
        translations: d.translations,
        isCorrect: false,
      })),
    ];

    return allOptions.sort(
      (a, b) => hashStr('opt:' + currentCard.id + a.key) - hashStr('opt:' + currentCard.id + b.key)
    );
  }, [currentCard, isQuizMode, cards, currentIndex]);

  const x = useMotionValue(0);
  const rotate = useTransform(x, [-200, 200], [-10, 10]);
  const {
    flipRotateY,
    frontVisibility,
    frontOpacity,
    backVisibility,
    backOpacity,
    flipContainerStyle,
    frontPlaneStyle,
    backPlaneStyle,
    resetFlipInstant,
  } = useCardFlip3D(isFlipped);

  const swipeRightOpacity = useTransform(x, [50, 150], [0, 1]);
  const swipeLeftOpacity = useTransform(x, [-50, -150], [0, 1]);

  const showActionFeedback = useCallback(
    (toast: { message: string; colorClass: string; bgColorClass: string }, durationMs = 2000) => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      setActionToast(toast);
      toastTimerRef.current = setTimeout(() => {
        setActionToast(null);
        toastTimerRef.current = null;
      }, durationMs);
    },
    []
  );

  const handleNext = useCallback((quality: number | null) => {
    if (!currentCard || isAdvancingRef.current) return;
    isAdvancingRef.current = true;

    if (quality !== null) {
      const snapshot = cards.find(c => c.id === currentCard.id) || currentCard;
      setReviewHistory(prev => [...prev, { index: currentIndex, previousCard: { ...snapshot }, quality }]);
      onReviewCard(currentCard.id, quality);

      let toastMsg = "";
      let toastColor = "";
      let toastBg = "";

      if (quality === 1) {
        toastMsg = "Again"; toastColor = "text-red-500"; toastBg = "bg-red-500/10 border-red-500/20";
      } else if (quality === 3) {
        toastMsg = "Learned"; toastColor = "text-blue-500"; toastBg = "bg-blue-500/10 border-blue-500/20";
      } else if (quality === 5) {
        toastMsg = "Mastered"; toastColor = "text-green-500"; toastBg = "bg-green-500/10 border-green-500/20";
      }

      showActionFeedback({ message: toastMsg, colorClass: toastColor, bgColorClass: toastBg }, 2000);
    }

    // Reset position instantly
    x.set(0);

    // Flip back first
    setIsFlipped(false);
    setShowBookHint(false);
    setSelectedQuizOption(null);
    setClozeInput('');
    setClozeResult(null);
    setClozeHintCount(0);

    if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
    // Wait for flip to partially complete before changing content
    advanceTimerRef.current = setTimeout(() => {
      advanceTimerRef.current = null;
      isAdvancingRef.current = false;
      setCurrentIndex(prev => {
        const nextIndex = prev + 1;
        if (nextIndex >= queue.length) {
          setShowConfetti(true);
          onSessionComplete();
        }
        return nextIndex;
      });
    }, isQuizMode || isClozeMode ? 100 : 300);
  }, [currentCard, cards, currentIndex, onReviewCard, queue.length, onSessionComplete, x, isQuizMode, isClozeMode, showActionFeedback]);

  const handleSelectQuizOption = useCallback((option: string) => {
    if (!currentCard || selectedQuizOption !== null) return;
    setSelectedQuizOption(option);
    const isCorrect = option === currentCard.mainDefinition.trim();
    const quality = isCorrect ? 3 : 1;
    const snapshot = cards.find(c => c.id === currentCard.id) || currentCard;
    setReviewHistory(prev => [...prev, { index: currentIndex, previousCard: { ...snapshot }, quality }]);
    onReviewCard(currentCard.id, quality);
  }, [currentCard, cards, currentIndex, selectedQuizOption, onReviewCard]);

  const handleUpgradeToMastered = useCallback(() => {
    if (!currentCard) return;
    onReviewCard(currentCard.id, 5, { skipActivity: true });
    setReviewHistory(prev => {
      if (prev.length === 0) return prev;
      const copy = [...prev];
      copy[copy.length - 1] = { ...copy[copy.length - 1], quality: 5 };
      return copy;
    });
    showActionFeedback(
      { message: 'Mastered', colorClass: 'text-green-500', bgColorClass: 'bg-green-500/10 border-green-500/20' },
      1800
    );
    handleNext(null);
  }, [currentCard, onReviewCard, showActionFeedback, handleNext]);

  const handleSubmitCloze = useCallback((e?: React.FormEvent, forceGiveUp = false) => {
    if (e) e.preventDefault();
    if (!currentCard || clozeResult !== null) return;
    const isCorrect = !forceGiveUp && isValidClozeAnswer(clozeInput, currentCard.word, clozePrompt?.answer);
    const quality = isCorrect ? 3 : 1;
    setClozeResult(isCorrect ? 'correct' : 'incorrect');
    const snapshot = cards.find(c => c.id === currentCard.id) || currentCard;
    setReviewHistory(prev => [...prev, { index: currentIndex, previousCard: { ...snapshot }, quality }]);
    onReviewCard(currentCard.id, quality);
  }, [currentCard, clozeInput, clozeResult, clozePrompt?.answer, cards, currentIndex, onReviewCard]);

  const handleUndo = useCallback(() => {
    if (reviewHistory.length === 0) return;
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    isAdvancingRef.current = false;

    const lastEntry = reviewHistory[reviewHistory.length - 1];
    setReviewHistory(prev => prev.slice(0, -1));
    onRestoreCard?.(lastEntry.previousCard);
    x.set(0);
    resetFlipInstant(false);
    setIsFlipped(false);
    setShowBookHint(false);
    setSelectedQuizOption(null);
    setClozeInput('');
    setClozeResult(null);
    setClozeHintCount(0);
    setShowConfetti(false);
    setCurrentIndex(lastEntry.index);
    showActionFeedback(
      {
        message: "Undone",
        colorClass: "text-amber-500",
        bgColorClass: "bg-amber-500/10 border-amber-500/20",
      },
      1800
    );
  }, [reviewHistory, onRestoreCard, x, resetFlipInstant, showActionFeedback]);

  const handleReviewMissedCards = useCallback((missedCards: Flashcard[]) => {
    if (missedCards.length === 0) return;
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    isAdvancingRef.current = false;
    setQueue(missedCards);
    setCurrentIndex(0);
    setReviewHistory([]);
    resetFlipInstant(false);
    setIsFlipped(false);
    setShowBookHint(false);
    setSelectedQuizOption(null);
    setClozeInput('');
    setClozeResult(null);
    setClozeHintCount(0);
    setShowConfetti(false);
  }, [resetFlipInstant]);

  // Keyboard support for desktop
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        if (reviewHistory.length > 0) {
          e.preventDefault();
          handleUndo();
        }
        return;
      }

      if (!currentCard) return;

      if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'h' && bookSourceTitle) {
        if (!isFlipped && !isClozeMode && (!isQuizMode || selectedQuizOption === null)) {
          e.preventDefault();
          setShowBookHint(prev => !prev);
          return;
        }
      }

      if (isQuizMode) {
        if (selectedQuizOption === null) {
          const num = parseInt(e.key, 10);
          if (num >= 1 && num <= quizOptions.length) {
            e.preventDefault();
            handleSelectQuizOption(quizOptions[num - 1].key);
          }
        } else if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight') {
          e.preventDefault();
          handleNext(null);
        }
        return;
      }

      if (isClozeMode) {
        if (clozeResult !== null && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight')) {
          e.preventDefault();
          handleNext(null);
        }
        return;
      }

      switch (e.key) {
        case 'ArrowLeft':
          if (isFlipped) handleNext(1);
          break;
        case 'ArrowRight':
          if (isFlipped) handleNext(5);
          break;
        case 'ArrowDown':
        case 'ArrowUp':
          if (isFlipped) handleNext(3);
          break;
        case ' ':
        case 'Enter':
          e.preventDefault();
          setIsFlipped(prev => !prev);
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleNext, handleUndo, reviewHistory.length, currentCard, isFlipped, isQuizMode, isClozeMode, clozeResult, selectedQuizOption, quizOptions, handleSelectQuizOption, bookSourceTitle]);

  const handleDragEnd = (_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (!isFlipped) return;
    const threshold = 100;
    if (info.offset.x > threshold) {
      handleNext(5);
    } else if (info.offset.x < -threshold) {
      handleNext(1);
    }
  };

  if (!isInitialized) return null;

  if (!currentCard) {
    const isAllMastered = cards.length > 0 && cards.every(c => c.status === FlashcardStatus.Mastered);
    const totalReviewed = reviewHistory.length;
    const masteredInSession = reviewHistory.filter(r => r.quality === 5).length;
    const learnedInSession = reviewHistory.filter(r => r.quality === 3).length;
    const againEntries = reviewHistory.filter(r => r.quality === 1);
    const againInSession = againEntries.length;
    const accuracy = totalReviewed > 0 ? Math.round(((masteredInSession + learnedInSession) / totalReviewed) * 100) : 100;
    const missedCards = Array.from(
      new Map<string, Flashcard>(againEntries.map(r => [r.previousCard.id, r.previousCard])).values()
    );

    return (
      <div className="max-w-lg mx-auto flex flex-col items-center justify-center min-h-[65vh] py-8 px-4 space-y-6 animate-in fade-in slide-in-from-bottom-4">
        {showConfetti && !prefersReducedMotion && (
          <div className="fixed inset-0 z-[100] pointer-events-none">
            <Confetti
              width={width}
              height={height}
              recycle={false}
              numberOfPieces={500}
              gravity={0.15}
            />
          </div>
        )}
        <div className="p-5 bg-green-50 dark:bg-green-900/20 rounded-full">
          <CheckCircle className="h-14 w-14 text-green-500" />
        </div>
        <div className="text-center space-y-2">
          <h2 className="text-3xl font-serif font-bold text-slate-900 dark:text-white">
            {isAllMastered ? "All Cards Mastered!" : "Session Complete!"}
          </h2>
          <p className="text-slate-500 dark:text-slate-400">
            {isAllMastered
              ? "Great job! You've mastered all your cards."
              : totalReviewed > 0
                ? `You reviewed ${totalReviewed} card${totalReviewed === 1 ? '' : 's'} with ${accuracy}% accuracy.`
                : "You've reviewed all your cards for now."}
          </p>
        </div>

        {totalReviewed > 0 && (
          <div className="w-full bg-white dark:bg-slate-800 rounded-3xl border border-slate-100 dark:border-slate-700 p-6 shadow-sm space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-700/60">
                <p className="text-2xl font-bold text-slate-900 dark:text-white">{totalReviewed}</p>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mt-0.5">Reviewed</p>
              </div>
              <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-100 dark:border-emerald-800/40">
                <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">{accuracy}%</p>
                <p className="text-xs font-medium text-emerald-700/80 dark:text-emerald-300/80 mt-0.5">Accuracy</p>
              </div>
              <div className="p-3 rounded-2xl bg-blue-50 dark:bg-blue-900/20 border border-blue-100 dark:border-blue-800/40">
                <p className="text-2xl font-bold text-blue-600 dark:text-blue-400">{masteredInSession + learnedInSession}</p>
                <p className="text-xs font-medium text-blue-700/80 dark:text-blue-300/80 mt-0.5">Recalled</p>
              </div>
              <div className="p-3 rounded-2xl bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-800/40">
                <p className="text-2xl font-bold text-red-600 dark:text-red-400">{againInSession}</p>
                <p className="text-xs font-medium text-red-700/80 dark:text-red-300/80 mt-0.5">Missed</p>
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-center gap-3 w-full justify-center z-10">
          {missedCards.length > 0 && (
            <button
              onClick={() => handleReviewMissedCards(missedCards)}
              className="w-full sm:w-auto whitespace-nowrap inline-flex items-center justify-center gap-2 px-6 py-3 bg-brand-600 hover:bg-brand-700 text-white rounded-xl font-semibold transition-colors shadow-lg shadow-brand-500/25"
            >
              <RefreshCw className="h-4 w-4 shrink-0" />
              Review Missed Cards ({missedCards.length})
            </button>
          )}
          {reviewHistory.length > 0 && (
            <button
              onClick={handleUndo}
              className="w-full sm:w-auto whitespace-nowrap inline-flex items-center justify-center gap-2 px-5 py-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-xl font-medium transition-colors"
            >
              <Undo2 className="h-4 w-4 shrink-0" />
              Undo Last
            </button>
          )}
          {onExitToDashboard && (
            <button
              onClick={onExit}
              className="w-full sm:w-auto whitespace-nowrap px-5 py-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-xl font-medium transition-colors"
            >
              Back to My Deck
            </button>
          )}
          <button
            onClick={onExitToDashboard || onExit}
            className="w-full sm:w-auto whitespace-nowrap px-6 py-3 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 rounded-xl font-medium hover:bg-slate-800 dark:hover:bg-white transition-colors shadow-lg shadow-slate-900/20"
          >
            Return to Dashboard
          </button>
        </div>
      </div>
    );
  }

  // If we've gone past the last card (due to state update delay), show completion or null
  if (currentIndex >= queue.length) {
    return null;
  }

  const progress = ((currentIndex) / queue.length) * 100;

  return (
    <div className="max-w-xl mx-auto study-viewport-height flex flex-col">
      <div className="flex items-center justify-between mb-4 sm:mb-6 px-1 sm:px-4 shrink-0">
        <button
          type="button"
          onClick={onExit}
          aria-label="Exit study session"
          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center -ml-1 sm:-ml-2 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-full transition-colors"
        >
          <ArrowLeft className="h-5 w-5 sm:h-6 sm:w-6" />
        </button>
        <div className="flex-1 mx-3 sm:mx-6 bg-slate-200 dark:bg-slate-700 rounded-full h-2">
          <div
            className="bg-brand-500 h-2 rounded-full transition-all duration-300"
            style={{ width: `${progress}%` }}
          />
        </div>
        <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
          <button
            type="button"
            onClick={handleUndo}
            disabled={reviewHistory.length === 0}
            title="Undo last review (⌘Z / Ctrl+Z)"
            aria-label="Undo last review"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none transition-colors"
          >
            <Undo2 className="h-4 w-4" />
            <span className="hidden sm:inline">Undo</span>
          </button>
          <span className="text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400 tabular-nums">
            {currentIndex + 1} / {queue.length}
          </span>
        </div>
      </div>

      {/* Action Toast */}
      <div className="fixed sm:absolute safe-floating-top sm:top-24 left-1/2 -translate-x-1/2 z-50 pointer-events-none">
        <AnimatePresence>
          {actionToast && (
            <motion.div
              initial={{ opacity: 0, y: -20, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.9 }}
              transition={{ duration: 0.2 }}
              className={`px-4 py-2 rounded-full border backdrop-blur-sm shadow-sm font-bold tracking-wider uppercase text-xs sm:text-sm flex items-center gap-2 ${actionToast.colorClass} ${actionToast.bgColorClass}`}
            >
              {actionToast.message}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div className="flex-1 min-h-0 relative perspective-1000 mb-2 sm:mb-6 sm:px-12 flex justify-center items-center">
        {isQuizMode ? (
          <div className="w-full max-w-lg max-h-full overflow-y-auto custom-scrollbar bg-white dark:bg-slate-800 rounded-3xl shadow-xl border border-slate-100 dark:border-slate-700 p-4 sm:p-8 flex flex-col gap-4 sm:gap-6">
            <div className="text-center space-y-2 border-b border-slate-100 dark:border-slate-700 pb-4 sm:pb-5">
              <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 mb-1">
                <div className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-full bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 text-[11px] sm:text-xs font-bold uppercase tracking-wider">
                  <ListChecks className="h-3.5 w-3.5 shrink-0" />
                  Multiple-Choice Quiz
                </div>
                {currentCardComplexity && (
                  <span
                    data-testid="study-card-complexity-badge"
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                      currentCardComplexity === 'advanced'
                        ? 'bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800/60'
                        : currentCardComplexity === 'intermediate'
                          ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60'
                          : 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
                    }`}
                  >
                    {currentCardComplexity}
                  </span>
                )}
                {currentCardChapter && (
                  <span
                    data-testid="study-card-chapter-badge"
                    className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60"
                  >
                    {currentCardChapter}
                  </span>
                )}
              </div>
              <h2 className={`${getAdaptiveWordHeadingClass(currentCard.word, 'quiz')} font-serif font-bold text-slate-900 dark:text-white break-words max-w-full px-1`}>
                {currentCard.word}
              </h2>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {currentCard.partOfSpeech && (
                  <span className="text-xs italic text-slate-400 dark:text-slate-500">{currentCard.partOfSpeech}</span>
                )}
                {currentCard.phonetic && (
                  <span className="text-sm text-slate-400 dark:text-slate-500 font-serif italic">{currentCard.phonetic}</span>
                )}
                <button
                  type="button"
                  onClick={() => playAudio(currentCard.word, currentCard.audio)}
                  className="p-2 text-slate-500 dark:text-slate-400 hover:text-brand-500 hover:bg-brand-50 dark:hover:bg-brand-900/30 rounded-full transition-colors"
                  title="Listen to pronunciation"
                  aria-label={`Listen to pronunciation of ${currentCard.word}`}
                >
                  <Volume2 className="h-4 w-4" />
                </button>
              </div>

              {bookSourceTitle && currentCard.example && (
                <div className="pt-2 flex flex-col items-center">
                  {!showBookHint ? (
                    <button
                      type="button"
                      data-testid="book-hint-button"
                      onClick={() => setShowBookHint(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors"
                    >
                      <Lightbulb className="h-3.5 w-3.5 text-amber-500" />
                      Show Book Hint
                    </button>
                  ) : (
                    <div
                      data-testid="book-hint-content"
                      className="w-full mt-1 p-3 sm:p-3.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 text-left space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 min-w-0">
                          <BookOpen className="h-3 w-3 shrink-0" />
                          <span className="truncate">From {bookSourceTitle}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowBookHint(false)}
                          className="text-[11px] font-semibold text-amber-700/80 dark:text-amber-400/80 hover:underline shrink-0"
                        >
                          Hide Hint
                        </button>
                      </div>
                      <p className="text-xs sm:text-sm italic font-serif text-slate-700 dark:text-slate-200 leading-relaxed">
                        {renderHighlightedBookSentence(currentCard.example, currentCard.word)}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-2.5 sm:space-y-3">
              {quizOptions.map((option, idx) => {
                const isCorrectOption = option.isCorrect;
                const isSelected = selectedQuizOption === option.key;
                const hasAnswered = selectedQuizOption !== null;
                const resolvedOpt = resolveMeaningDisplay(
                  option.englishText,
                  option.translations,
                  languagePreference
                );

                let optionClasses =
                  'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 hover:border-indigo-400 dark:hover:border-indigo-500 hover:bg-indigo-50/40 dark:hover:bg-indigo-900/20 text-slate-700 dark:text-slate-200';
                if (hasAnswered) {
                  if (isCorrectOption) {
                    optionClasses =
                      'border-emerald-500 bg-emerald-50 dark:bg-emerald-900/30 text-emerald-900 dark:text-emerald-100 ring-1 ring-emerald-500';
                  } else if (isSelected) {
                    optionClasses =
                      'border-red-500 bg-red-50 dark:bg-red-900/30 text-red-900 dark:text-red-100 ring-1 ring-red-500';
                  } else {
                    optionClasses =
                      'border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-900/20 text-slate-400 dark:text-slate-500 opacity-60';
                  }
                }

                return (
                  <button
                    key={option.key}
                    data-testid={`quiz-option-${idx}`}
                    disabled={hasAnswered}
                    onClick={() => handleSelectQuizOption(option.key)}
                    className={`w-full text-left p-3 sm:p-4 rounded-2xl border-2 transition-all flex items-start gap-2.5 sm:gap-3 ${optionClasses}`}
                  >
                    <span className="shrink-0 w-6 h-6 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 text-xs font-bold flex items-center justify-center text-slate-500 dark:text-slate-400 mt-0.5">
                      {idx + 1}
                    </span>
                    <div className="flex-1 min-w-0 space-y-1.5">
                      {resolvedOpt.showEnglish && (
                        <p
                          lang="en"
                          dir="ltr"
                          data-testid="quiz-option-en"
                          className="text-sm sm:text-base leading-snug font-medium text-left"
                        >
                          {resolvedOpt.englishText}
                        </p>
                      )}
                      {resolvedOpt.showPersian && (
                        <p
                          lang="fa"
                          dir="rtl"
                          data-testid="quiz-option-fa"
                          className={
                            resolvedOpt.showEnglish
                              ? 'font-persian text-xs sm:text-sm leading-relaxed text-right pt-1.5 border-t border-slate-200/70 dark:border-slate-700/70 opacity-95'
                              : 'font-persian text-sm sm:text-base leading-relaxed font-medium text-right'
                          }
                        >
                          {resolvedOpt.persianText}
                        </p>
                      )}
                    </div>
                    {hasAnswered && isCorrectOption && (
                      <CheckCircle className="h-5 w-5 text-emerald-500 shrink-0 mt-0.5" />
                    )}
                    {hasAnswered && isSelected && !isCorrectOption && (
                      <XCircle className="h-5 w-5 text-red-500 shrink-0 mt-0.5" />
                    )}
                  </button>
                );
              })}
            </div>

            {selectedQuizOption !== null && (
              <div className="pt-3 space-y-3 border-t border-slate-100 dark:border-slate-700">
                {(currentCard.example || currentCard.image) && (
                  <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-700/70 flex items-center gap-3">
                    {currentCard.image && (
                      <img
                        src={currentCard.image}
                        alt={`Visual mnemonic for ${currentCard.word}`}
                        className="w-14 h-14 rounded-xl object-contain bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0"
                        loading="lazy"
                      />
                    )}
                    {currentCard.example && (
                      <p className="text-xs sm:text-sm italic font-serif text-slate-600 dark:text-slate-300 leading-relaxed">
                        “{currentCard.example}”
                      </p>
                    )}
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`text-xs sm:text-sm font-semibold ${
                      selectedQuizOption === currentCard.mainDefinition.trim()
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {selectedQuizOption === currentCard.mainDefinition.trim()
                      ? 'Correct! Marked as Learned.'
                      : 'Not quite — marked for review again.'}
                  </span>
                  <div className="ml-auto flex items-center gap-2">
                    {selectedQuizOption === currentCard.mainDefinition.trim() && (
                      <button
                        type="button"
                        data-testid="quiz-mark-mastered-btn"
                        onClick={handleUpgradeToMastered}
                        className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-50 dark:bg-emerald-900/30 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-700 text-xs sm:text-sm font-semibold rounded-xl transition-colors"
                      >
                        <CheckCircle className="h-4 w-4" />
                        Mark Mastered
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleNext(null)}
                      className="inline-flex items-center gap-2 px-4 sm:px-5 py-2 sm:py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-xl shadow-md shadow-indigo-500/20 transition-colors"
                    >
                      Next Question
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : isClozeMode ? (
          <div
            data-testid="cloze-study-card"
            className="w-full max-w-lg max-h-full overflow-y-auto custom-scrollbar bg-white dark:bg-slate-800 rounded-3xl shadow-xl border border-slate-100 dark:border-slate-700 p-5 sm:p-8 flex flex-col gap-5"
          >
            <div className="text-center space-y-2 border-b border-slate-100 dark:border-slate-700 pb-4">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold uppercase tracking-wider">
                <PenLine className="h-3.5 w-3.5" />
                Fill-in-the-Blank
              </div>
              {currentCard.partOfSpeech && (
                <p className="text-xs italic text-slate-500 dark:text-slate-400">
                  {currentCard.partOfSpeech} · {currentCard.word.length} letters
                </p>
              )}
            </div>

            {clozePrompt?.hasSentenceMatch && (
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-700">
                <p
                  data-testid="cloze-masked-sentence"
                  className="text-base sm:text-lg font-serif italic text-slate-800 dark:text-slate-100 leading-relaxed text-center"
                >
                  “{clozePrompt.maskedSentence}”
                </p>
              </div>
            )}

            <div className="p-3.5 rounded-2xl bg-brand-50/50 dark:bg-brand-900/15 border border-brand-100 dark:border-brand-800/40">
              <p className="text-[11px] font-bold uppercase tracking-wider text-brand-700 dark:text-brand-400 mb-1">
                Meaning Cue
              </p>
              <MeaningDisplay
                englishText={currentCard.mainDefinition}
                translations={currentCard.translations}
                preference={languagePreference}
                variant="compact"
                englishClassName="text-sm sm:text-base text-slate-700 dark:text-slate-200 leading-relaxed"
                testIdPrefix="cloze-cue"
              />
            </div>

            {clozeResult === null ? (
              <form onSubmit={handleSubmitCloze} className="space-y-3">
                <input
                  type="text"
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  data-testid="cloze-answer-input"
                  aria-label="Type the missing word"
                  value={clozeInput}
                  onChange={(e) => setClozeInput(e.target.value)}
                  placeholder={
                    clozeHintCount > 0
                      ? `Hint: ${currentCard.word.slice(0, clozeHintCount)}${'•'.repeat(Math.max(0, currentCard.word.length - clozeHintCount))}`
                      : 'Type the missing word...'
                  }
                  className="w-full px-4 py-3 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border-2 border-slate-200 dark:border-slate-600 text-base sm:text-lg font-serif font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setClozeHintCount(c => Math.min(currentCard.word.length - 1, c + 1))}
                      disabled={clozeHintCount >= currentCard.word.length - 1}
                      className="px-3 py-2 rounded-xl text-xs font-semibold bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60 hover:bg-amber-100 disabled:opacity-40 transition-colors"
                    >
                      Letter Hint
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSubmitCloze(undefined, true)}
                      className="px-3 py-2 rounded-xl text-xs font-semibold text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                    >
                      Reveal Answer
                    </button>
                  </div>
                  <button
                    type="submit"
                    data-testid="cloze-check-btn"
                    disabled={!clozeInput.trim()}
                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold shadow-md shadow-emerald-500/20 disabled:opacity-45 transition-colors"
                  >
                    Check Answer
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-700">
                <div
                  data-testid="cloze-feedback"
                  className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                    clozeResult === 'correct'
                      ? 'bg-emerald-50 dark:bg-emerald-900/25 border-emerald-200 dark:border-emerald-700 text-emerald-900 dark:text-emerald-100'
                      : 'bg-red-50 dark:bg-red-900/25 border-red-200 dark:border-red-700 text-red-900 dark:text-red-100'
                  }`}
                >
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider">
                      {clozeResult === 'correct' ? 'Correct!' : 'Answer'}
                    </p>
                    <p className="text-xl font-serif font-bold mt-0.5">{currentCard.word}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => playAudio(currentCard.word, currentCard.audio)}
                    aria-label={`Listen to pronunciation of ${currentCard.word}`}
                    className="p-2 rounded-full bg-white/80 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:text-brand-600"
                  >
                    <Volume2 className="h-5 w-5" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {clozeResult === 'correct' && (
                    <button
                      type="button"
                      onClick={handleUpgradeToMastered}
                      className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-50 dark:bg-emerald-900/30 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-700 text-xs sm:text-sm font-semibold rounded-xl transition-colors"
                    >
                      <CheckCircle className="h-4 w-4" />
                      Mark Mastered
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="cloze-next-btn"
                    onClick={() => handleNext(null)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-xl shadow-md shadow-emerald-500/20 transition-colors"
                  >
                    Next Word
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
        <>
        {/* Swipe Indicators */}
        <motion.div style={{ opacity: swipeRightOpacity, pointerEvents: 'none' }} className="absolute left-0 top-1/2 -translate-y-1/2 z-0 flex flex-col items-center text-green-500">
          <MoveRight className="h-8 w-8 sm:h-10 sm:w-10" />
          <span className="font-bold tracking-widest uppercase mt-2 text-xs">Mastered</span>
        </motion.div>
        <motion.div style={{ opacity: swipeLeftOpacity, pointerEvents: 'none' }} className="absolute right-0 top-1/2 -translate-y-1/2 z-0 flex flex-col items-center text-red-500">
          <MoveLeft className="h-8 w-8 sm:h-10 sm:w-10" />
          <span className="font-bold tracking-widest uppercase mt-2 text-xs">Again</span>
        </motion.div>

        <motion.div
          className="relative w-full h-full cursor-pointer group perspective-1000 z-10 mx-auto max-w-sm"
          style={{
            x,
            rotateZ: rotate,
          }}
          drag={isFlipped ? 'x' : false}
          dragConstraints={{ left: 0, right: 0 }}
          dragElastic={0.8}
          onDragEnd={handleDragEnd}
          onClick={() => setIsFlipped(prev => !prev)}
          whileDrag={{ scale: 1.04, cursor: "grabbing" }}
        >
          <motion.div
            className="relative w-full h-full preserve-3d"
            style={{
              ...flipContainerStyle,
              rotateY: flipRotateY,
            }}
          >
            {/* Front of Card - Word (or Audio-First Prompt in Listening Mode) */}
            <div
              data-testid="study-card-front"
              aria-hidden={isFlipped}
              className="absolute inset-0 backface-hidden"
              style={frontPlaneStyle}
            >
              <motion.div
                style={{ opacity: frontOpacity, visibility: frontVisibility }}
                className="relative w-full h-full bg-white dark:bg-slate-800 rounded-3xl shadow-xl shadow-slate-200/50 dark:shadow-none border border-slate-100 dark:border-slate-700 flex flex-col items-center justify-between p-5 sm:p-8 text-center hover:shadow-2xl transition-shadow overflow-hidden"
              >
                {/* Drag Overlays */}
                <motion.div style={{ opacity: swipeRightOpacity }} className="absolute inset-0 rounded-3xl pointer-events-none bg-green-500/10 dark:bg-green-500/20" />
                <motion.div style={{ opacity: swipeLeftOpacity }} className="absolute inset-0 rounded-3xl pointer-events-none bg-red-500/10 dark:bg-red-500/20" />

                <div className="h-4 shrink-0" aria-hidden="true" />

                <div className="relative z-10 flex-1 min-h-0 flex flex-col items-center justify-start w-full overflow-y-auto custom-scrollbar py-2">
                  <div className="my-auto w-full flex flex-col items-center">
                    {isListeningMode ? (
                      <div data-testid="listening-front-prompt" className="flex flex-col items-center gap-4">
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-50 dark:bg-sky-900/30 text-sky-700 dark:text-sky-300 text-xs font-bold uppercase tracking-wider border border-sky-200 dark:border-sky-800/60">
                          <Headphones className="h-3.5 w-3.5" />
                          Listening Recall
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            playAudio(currentCard.word, currentCard.audio);
                          }}
                          aria-label="Replay pronunciation"
                          className="w-20 h-20 rounded-full bg-sky-500 hover:bg-sky-600 text-white shadow-xl shadow-sky-500/30 flex items-center justify-center transition-transform active:scale-95"
                        >
                          <Volume2 className="h-9 w-9" />
                        </button>
                        <p className="text-sm text-slate-500 dark:text-slate-400">
                          Tap the speaker to replay · Recall the word &amp; meaning
                        </p>
                        {currentCard.partOfSpeech && (
                          <span className="text-xs italic text-slate-400 dark:text-slate-500">
                            Hint: {currentCard.partOfSpeech}
                          </span>
                        )}
                      </div>
                    ) : (
                      <>
                        {(currentCardComplexity || currentCardChapter) && (
                          <div className="mb-3 flex flex-wrap items-center justify-center gap-1.5">
                            {currentCardComplexity && (
                              <span
                                data-testid="study-card-complexity-badge"
                                className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                                  currentCardComplexity === 'advanced'
                                    ? 'bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800/60'
                                    : currentCardComplexity === 'intermediate'
                                      ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60'
                                      : 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
                                }`}
                              >
                                {currentCardComplexity}
                              </span>
                            )}
                            {currentCardChapter && (
                              <span
                                data-testid="study-card-chapter-badge"
                                className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60"
                              >
                                {currentCardChapter}
                              </span>
                            )}
                          </div>
                        )}
                        <h2 className={`${getAdaptiveWordHeadingClass(currentCard.word, 'study')} font-serif font-bold text-slate-900 dark:text-white mb-2 sm:mb-3 break-words max-w-full px-1`}>
                          {currentCard.word}
                        </h2>
                        {currentCard.partOfSpeech && (
                          <span
                            data-testid="study-card-front-pos"
                            className="inline-block px-2.5 py-0.5 mb-2.5 sm:mb-3 rounded-full bg-slate-100 dark:bg-slate-700/80 text-slate-600 dark:text-slate-300 text-xs font-medium italic font-serif"
                          >
                            {currentCard.partOfSpeech}
                          </span>
                        )}
                        <div className="flex flex-wrap items-center gap-2 sm:gap-3 justify-center max-w-full">
                          {currentCard.phonetic && (
                            <p className="text-lg sm:text-2xl text-slate-500 dark:text-slate-400 font-serif italic break-words">
                              {currentCard.phonetic}
                            </p>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              playAudio(currentCard.word, currentCard.audio);
                            }}
                            className="p-2 text-slate-500 dark:text-slate-400 hover:text-brand-500 hover:bg-brand-50 dark:hover:bg-brand-900/30 rounded-full transition-colors"
                            title="Listen to pronunciation"
                            aria-label={`Listen to pronunciation of ${currentCard.word}`}
                          >
                            <Volume2 className="h-5 w-5 sm:h-6 sm:w-6" />
                          </button>
                        </div>

                        {bookSourceTitle && currentCard.example && (
                          <div
                            className="mt-4 sm:mt-6 w-full flex flex-col items-center"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {!showBookHint ? (
                              <button
                                type="button"
                                data-testid="book-hint-button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setShowBookHint(true);
                                }}
                                className="inline-flex items-center gap-2 px-3.5 sm:px-4 py-2 rounded-full text-xs font-semibold bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-all shadow-sm"
                              >
                                <Lightbulb className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                                <span>Show Book Hint</span>
                                <span className="hidden sm:inline text-[10px] opacity-70 font-mono">(H)</span>
                              </button>
                            ) : (
                              <div
                                data-testid="book-hint-content"
                                className="w-full p-3.5 sm:p-4 rounded-2xl bg-amber-50/80 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/60 text-left space-y-2"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 min-w-0">
                                    <BookOpen className="h-3 w-3 shrink-0" />
                                    <span className="truncate">From {bookSourceTitle}</span>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setShowBookHint(false);
                                    }}
                                    className="text-[11px] font-semibold text-amber-700/80 dark:text-amber-400/80 hover:underline shrink-0"
                                  >
                                    Hide Hint
                                  </button>
                                </div>
                                <p className="text-xs sm:text-sm italic font-serif text-slate-700 dark:text-slate-200 leading-relaxed max-h-28 overflow-y-auto custom-scrollbar">
                                  {renderHighlightedBookSentence(currentCard.example, currentCard.word)}
                                </p>
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>

                <div className="relative z-10 pt-2 shrink-0 text-slate-500 dark:text-slate-400 flex items-center gap-2 opacity-80 group-hover:opacity-100 transition-opacity">
                  <RotateCw className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  <span className="sm:hidden text-[11px] uppercase tracking-widest font-medium">Tap to reveal</span>
                  <span className="hidden sm:inline text-xs uppercase tracking-widest font-medium">Click or press Space to reveal</span>
                </div>
              </motion.div>
            </div>

            {/* Back of Card - Definition & Controls */}
            <div
              data-testid="study-card-back"
              aria-hidden={!isFlipped}
              className="absolute inset-0 backface-hidden rotate-y-180"
              style={backPlaneStyle}
            >
              <motion.div
                style={{ opacity: backOpacity, visibility: backVisibility }}
                className="relative w-full h-full bg-slate-900 rounded-3xl shadow-xl flex flex-col p-5 sm:p-7 text-center overflow-hidden"
              >
                {/* Drag Overlays */}
                <motion.div style={{ opacity: swipeRightOpacity }} className="absolute inset-0 rounded-3xl pointer-events-none bg-green-500/10" />
                <motion.div style={{ opacity: swipeLeftOpacity }} className="absolute inset-0 rounded-3xl pointer-events-none bg-red-500/10" />

                <div className="relative z-10 flex-1 min-h-0 flex flex-col items-center justify-start overflow-y-auto custom-scrollbar w-full pb-4">
                  <div className="my-auto w-full flex flex-col items-center py-1">
                    {/* Compact word anchor so users never lose context after flipping */}
                    <div
                      data-testid="study-card-back-header"
                      className="mb-2.5 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2"
                    >
                      <span className="text-lg sm:text-xl font-serif font-bold text-white break-words">
                        {currentCard.word}
                      </span>
                      {currentCard.phonetic && (
                        <span className="text-xs sm:text-sm text-slate-400 font-serif italic">
                          {currentCard.phonetic}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          playAudio(currentCard.word, currentCard.audio);
                        }}
                        aria-label={`Replay pronunciation of ${currentCard.word}`}
                        title="Replay pronunciation"
                        className="p-1.5 rounded-full text-slate-400 hover:text-brand-400 hover:bg-slate-800 transition-colors"
                      >
                        <Volume2 className="h-4 w-4" />
                      </button>
                    </div>

                    {currentCard.partOfSpeech && (
                      <span className="inline-block px-3 py-0.5 bg-brand-900/50 text-brand-300 text-[11px] sm:text-xs font-bold uppercase tracking-widest rounded-full mb-3 sm:mb-4 shrink-0">
                        {currentCard.partOfSpeech}
                      </span>
                    )}

                    {currentCard.image && (
                      <div className="mb-3 sm:mb-4 shrink-0 rounded-2xl overflow-hidden shadow-sm border border-slate-700 h-24 sm:h-36 px-2 flex justify-center bg-slate-800 items-center max-w-full w-auto mx-auto">
                        <img
                          src={currentCard.image}
                          alt={`Visual mnemonic for ${currentCard.word}`}
                          className="max-h-full max-w-full object-contain"
                          loading="lazy"
                        />
                      </div>
                    )}

                    <div className="mb-3.5 sm:mb-5 w-full max-w-full">
                      <MeaningDisplay
                        englishText={currentCard.mainDefinition}
                        translations={currentCard.translations}
                        preference={languagePreference}
                        variant="darkCard"
                        englishClassName="text-base sm:text-xl text-slate-50 leading-relaxed font-medium break-words text-center"
                        persianClassName={
                          languagePreference === 'both'
                            ? 'font-persian text-base sm:text-xl text-emerald-300 leading-relaxed font-medium break-words text-right pt-3 mt-1 border-t border-slate-700/80'
                            : 'font-persian text-lg sm:text-2xl text-slate-50 leading-relaxed font-medium break-words text-right'
                        }
                        testIdPrefix="study-card"
                      />
                    </div>
                    {currentCard.example && (
                      <div className="bg-slate-800/50 p-3 sm:p-4 rounded-xl w-full border border-slate-800">
                        <p className="text-slate-300 italic font-serif text-sm sm:text-lg leading-relaxed break-words">
                          "{currentCard.example}"
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* Integrated Controls */}
                <div className="relative z-10 pt-3.5 sm:pt-4 mt-2 sm:mt-3 border-t border-slate-800 grid grid-cols-3 gap-2 sm:gap-3 w-full shrink-0" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => handleNext(1)}
                    className="group/btn flex flex-col items-center justify-center p-2 sm:p-3 rounded-xl bg-slate-800 hover:bg-red-900/20 border border-slate-700 hover:border-red-700/50 transition-all text-center relative overflow-hidden"
                  >
                    <span className="text-xs sm:text-sm font-bold uppercase tracking-wide sm:tracking-wider text-slate-100 group-hover/btn:text-red-400 mb-0.5 sm:mb-1 z-10 transition-colors">Again</span>
                    <span className="text-[10px] text-slate-300 leading-tight mb-1 sm:mb-1.5 z-10 transition-colors">Review today</span>
                    <div className="flex text-[9px] sm:text-[10px] items-center gap-1 text-slate-400 bg-slate-900/60 px-1.5 sm:px-2 py-0.5 rounded border border-slate-700/70 z-10 transition-colors">
                      <MoveLeft className="w-3 h-3" />
                      <span className="sm:hidden">Swipe</span>
                      <span className="hidden sm:inline">← Key</span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleNext(3)}
                    data-testid="study-learned-btn"
                    className="group/btn flex flex-col items-center justify-center p-2 sm:p-3 rounded-xl bg-slate-800 hover:bg-blue-900/20 border border-slate-700 hover:border-blue-700/50 transition-all text-center relative overflow-hidden"
                  >
                    <span className="text-xs sm:text-sm font-bold uppercase tracking-wide sm:tracking-wider text-slate-100 group-hover/btn:text-blue-400 mb-0.5 sm:mb-1 z-10 transition-colors">Learned</span>
                    <span data-testid="study-learned-interval" className="text-[10px] text-slate-300 leading-tight mb-1 sm:mb-1.5 z-10 transition-colors">
                      {getLearnedNextIntervalLabel(currentCard.repetition)}
                    </span>
                    <div className="flex text-[9px] sm:text-[10px] items-center gap-1 text-slate-400 bg-slate-900/60 px-1.5 sm:px-2 py-0.5 rounded border border-slate-700/70 z-10 transition-colors">
                      <MoveUp className="w-3 h-3" />
                      <span className="sm:hidden">Tap</span>
                      <span className="hidden sm:inline">↑ Key</span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleNext(5)}
                    className="group/btn flex flex-col items-center justify-center p-2 sm:p-3 rounded-xl bg-slate-800 hover:bg-green-900/20 border border-slate-700 hover:border-green-700/50 transition-all text-center relative overflow-hidden"
                  >
                    <span className="text-xs sm:text-sm font-bold uppercase tracking-wide sm:tracking-wider text-slate-100 group-hover/btn:text-green-400 mb-0.5 sm:mb-1 z-10 transition-colors">Mastered</span>
                    <span className="text-[10px] text-slate-300 leading-tight mb-1 sm:mb-1.5 z-10 transition-colors">Complete</span>
                    <div className="flex text-[9px] sm:text-[10px] items-center gap-1 text-slate-400 bg-slate-900/60 px-1.5 sm:px-2 py-0.5 rounded border border-slate-700/70 z-10 transition-colors">
                      <MoveRight className="w-3 h-3" />
                      <span className="sm:hidden">Swipe</span>
                      <span className="hidden sm:inline">→ Key</span>
                    </div>
                  </button>
                </div>
              </motion.div>
            </div>
          </motion.div>
        </motion.div>
        </>
        )}
      </div>
    </div>
  );
};
