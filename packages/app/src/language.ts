import { create } from 'zustand';

type Language = 'sk' | 'en';

function initialLanguage(): Language {
  try {
    return localStorage.getItem('ll-language') === 'en' ? 'en' : 'sk';
  } catch {
    return 'sk';
  }
}

export const useLanguage = create<{ language: Language }>(() => ({ language: initialLanguage() }));

export function useTranslate() {
  const language = useLanguage((state) => state.language);
  return (sk: string, en: string) => (language === 'en' ? en : sk);
}

export function setLanguage(language: Language) {
  useLanguage.setState({ language });
  try {
    localStorage.setItem('ll-language', language);
  } catch {
    // The selection still applies for this session.
  }
}
