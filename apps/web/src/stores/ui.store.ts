import { create } from 'zustand';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface Toast {
  id: string;
  type: ToastType;
  title: string;
  message?: string;
}

interface UIState {
  theme: 'light' | 'dark' | 'system';
  sidebarCollapsed: boolean;
  mobileMenuOpen: boolean;
  activeModal: string | null;
  toasts: Toast[];
  setTheme: (theme: 'light' | 'dark' | 'system') => void;
  toggleSidebar: () => void;
  setMobileMenuOpen: (open: boolean) => void;
  openModal: (modalId: string) => void;
  closeModal: () => void;
  addToast: (toast: Omit<Toast, 'id'>) => void;
  removeToast: (id: string) => void;
}

export const useUIStore = create<UIState>((set) => ({
  theme: 'dark',
  sidebarCollapsed: false,
  mobileMenuOpen: false,
  activeModal: null,
  toasts: [],

  setTheme: (theme) => set({ theme }),
  toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  setMobileMenuOpen: (mobileMenuOpen) => set({ mobileMenuOpen }),
  openModal: (activeModal) => set({ activeModal }),
  closeModal: () => set({ activeModal: null }),

  addToast: (toastProps) => {
    const id = Math.random().toString(36).substring(2, 9);
    const duration =
      toastProps.type === 'error' ||
      toastProps.type === 'warning' ||
      (toastProps.message?.length ?? 0) > 80
        ? 7000
        : 3000;
    let added = false;
    set((state) => {
      // Avoid stacking identical toasts when a user taps Connect repeatedly.
      const duplicate = state.toasts.some(
        (t) =>
          t.type === toastProps.type &&
          t.title === toastProps.title &&
          t.message === toastProps.message,
      );
      if (duplicate) return state;
      added = true;
      return { toasts: [...state.toasts, { ...toastProps, id }] };
    });
    if (!added) return;
    setTimeout(() => {
      set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
    }, duration);
  },

  removeToast: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
}));
