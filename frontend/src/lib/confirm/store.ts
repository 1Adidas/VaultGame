import { create } from "zustand";

export interface ConfirmOptions {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

interface ConfirmState {
  isOpen: boolean;
  options: ConfirmOptions | null;
  resolver: ((accepted: boolean) => void) | null;
  confirm: (options: ConfirmOptions | string) => Promise<boolean>;
  close: (accepted: boolean) => void;
}

export const useConfirmStore = create<ConfirmState>((set, get) => ({
  isOpen: false,
  options: null,
  resolver: null,
  confirm: (input) => {
    const prevResolver = get().resolver;
    if (prevResolver) prevResolver(false);

    const options: ConfirmOptions =
      typeof input === "string" ? { message: input } : input;

    return new Promise<boolean>((resolve) => {
      set({ isOpen: true, options, resolver: resolve });
    });
  },
  close: (accepted) => {
    const resolve = get().resolver;
    set({ isOpen: false, options: null, resolver: null });
    if (resolve) resolve(accepted);
  },
}));

export const confirmAction = (input: ConfirmOptions | string) =>
  useConfirmStore.getState().confirm(input);

