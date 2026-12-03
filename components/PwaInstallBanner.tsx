import React, { useState, useEffect } from 'react';
import { X, Download, Share } from 'lucide-react';

const DISMISS_KEY = 'lumina_pwa_install_dismissed';

interface PwaInstallBannerProps {
    /** Defer prompting until the user has engaged (e.g., added cards or studied) */
    isEngaged?: boolean;
}

const isIosSafariBrowser = (): boolean => {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
    return isIos && isSafari;
};

const isDismissedInStorage = (): boolean => {
    try {
        return localStorage.getItem(DISMISS_KEY) === 'true';
    } catch {
        return false;
    }
};

const isStandaloneInstalled = (): boolean => {
    if (typeof window === 'undefined') return false;
    return (
        window.matchMedia('(display-mode: standalone)').matches ||
        (window.navigator as any).standalone === true
    );
};

export const PwaInstallBanner: React.FC<PwaInstallBannerProps> = ({ isEngaged = false }) => {
    const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
    const [isDismissed, setIsDismissed] = useState<boolean>(() => isDismissedInStorage());
    const [isInstalled, setIsInstalled] = useState<boolean>(() => isStandaloneInstalled());

    // Capture beforeinstallprompt immediately on mount so we never miss Chrome's early event
    // that fires before the user reaches the engagement threshold.
    useEffect(() => {
        if (isInstalled) return;

        const handleBeforeInstallPrompt = (e: Event) => {
            e.preventDefault();
            setDeferredPrompt(e);
        };

        const handleAppInstalled = () => {
            setDeferredPrompt(null);
            setIsInstalled(true);
        };

        window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
        window.addEventListener('appinstalled', handleAppInstalled);
        return () => {
            window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
            window.removeEventListener('appinstalled', handleAppInstalled);
        };
    }, [isInstalled]);

    const showIosGuide = isEngaged && !isDismissed && !isInstalled && isIosSafariBrowser();
    const showNativePrompt = isEngaged && !isDismissed && !isInstalled && !showIosGuide && Boolean(deferredPrompt);

    const handleInstall = async () => {
        if (!deferredPrompt) return;
        deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === 'accepted') {
            setIsInstalled(true);
        }
        setDeferredPrompt(null);
    };

    const handleDismiss = () => {
        try {
            localStorage.setItem(DISMISS_KEY, 'true');
        } catch {
            // ignore storage errors in restricted browsing modes
        }
        setIsDismissed(true);
    };

    if (!showNativePrompt && !showIosGuide) return null;

    return (
        <div
            data-testid={showIosGuide ? 'ios-pwa-install-banner' : 'pwa-install-banner'}
            className="fixed safe-floating-bottom left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md animate-in fade-in slide-in-from-bottom-4 duration-300"
        >
            <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl shadow-slate-900/10 dark:shadow-slate-900/50 flex items-center gap-3.5 p-4">
                <div className="w-10 h-10 bg-brand-600 rounded-xl flex items-center justify-center text-white font-serif font-bold text-xl shrink-0 shadow-md shadow-brand-500/30">
                    L
                </div>
                <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        {showIosGuide ? 'Install Lumina on iOS' : 'Add Lumina to Home Screen'}
                    </p>
                    {showIosGuide ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                            Tap <Share className="inline h-3.5 w-3.5 text-brand-600 dark:text-brand-400 -mt-0.5" /> <strong>Share</strong>, then <strong>Add to Home Screen</strong> for offline study.
                        </p>
                    ) : (
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Use it offline, like a native app.</p>
                    )}
                </div>
                {showNativePrompt && (
                    <button
                        type="button"
                        onClick={handleInstall}
                        className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold rounded-lg transition-colors shadow-sm shadow-brand-500/30"
                    >
                        <Download className="h-3.5 w-3.5" />
                        Install
                    </button>
                )}
                <button
                    type="button"
                    onClick={handleDismiss}
                    className="shrink-0 p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700"
                    aria-label="Dismiss install banner"
                >
                    <X className="h-4 w-4" />
                </button>
            </div>
        </div>
    );
};
