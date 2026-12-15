import { createStore, type StoreApi } from "zustand/vanilla";

/**
 * Form state for one native event edit sheet: the editable event fields, the
 * save flag and which date/time picker is open. The event date starts at the
 * moment the sheet mounts until `initialData` fills the form.
 */
export interface EventEditSheetState {
  title: string;
  description: string;
  location: string;
  dressCode: string;
  doorPolicy: string;
  entryWindow: string;
  lineup: string;
  perks: string;
  youtubeVideoUrl: string;
  price: string;
  maxAttendees: string;
  eventDate: Date;
  endDate: Date | null;
  eventImages: string[];
  isSaving: boolean;
  showDatePicker: boolean;
  showTimePicker: boolean;
  showEndDatePicker: boolean;
  showEndTimePicker: boolean;

  setTitle: (v: string) => void;
  setDescription: (v: string) => void;
  setLocation: (v: string) => void;
  setDressCode: (v: string) => void;
  setDoorPolicy: (v: string) => void;
  setEntryWindow: (v: string) => void;
  setLineup: (v: string) => void;
  setPerks: (v: string) => void;
  setYoutubeVideoUrl: (v: string) => void;
  setPrice: (v: string) => void;
  setMaxAttendees: (v: string) => void;
  setEventDate: (v: Date) => void;
  setEndDate: (v: Date | null) => void;
  setEventImages: (v: string[]) => void;
  /** Append picked images, keeping at most `max`. */
  appendEventImages: (uris: string[], max: number) => void;
  removeEventImage: (index: number) => void;
  setIsSaving: (v: boolean) => void;
  setShowDatePicker: (v: boolean) => void;
  setShowTimePicker: (v: boolean) => void;
  setShowEndDatePicker: (v: boolean) => void;
  setShowEndTimePicker: (v: boolean) => void;
}

export function createEventEditSheetStore(initialEventDate: Date): StoreApi<EventEditSheetState> {
  return createStore<EventEditSheetState>()((set) => ({
    title: "",
    description: "",
    location: "",
    dressCode: "",
    doorPolicy: "",
    entryWindow: "",
    lineup: "",
    perks: "",
    youtubeVideoUrl: "",
    price: "",
    maxAttendees: "",
    eventDate: initialEventDate,
    endDate: null,
    eventImages: [],
    isSaving: false,
    showDatePicker: false,
    showTimePicker: false,
    showEndDatePicker: false,
    showEndTimePicker: false,

    setTitle: (v) => set({ title: v }),
    setDescription: (v) => set({ description: v }),
    setLocation: (v) => set({ location: v }),
    setDressCode: (v) => set({ dressCode: v }),
    setDoorPolicy: (v) => set({ doorPolicy: v }),
    setEntryWindow: (v) => set({ entryWindow: v }),
    setLineup: (v) => set({ lineup: v }),
    setPerks: (v) => set({ perks: v }),
    setYoutubeVideoUrl: (v) => set({ youtubeVideoUrl: v }),
    setPrice: (v) => set({ price: v }),
    setMaxAttendees: (v) => set({ maxAttendees: v }),
    setEventDate: (v) => set({ eventDate: v }),
    setEndDate: (v) => set({ endDate: v }),
    setEventImages: (v) => set({ eventImages: v }),
    appendEventImages: (uris, max) => set((s) => ({ eventImages: [...s.eventImages, ...uris].slice(0, max) })),
    removeEventImage: (index) => set((s) => ({ eventImages: s.eventImages.filter((_, i) => i !== index) })),
    setIsSaving: (v) => set({ isSaving: v }),
    setShowDatePicker: (v) => set({ showDatePicker: v }),
    setShowTimePicker: (v) => set({ showTimePicker: v }),
    setShowEndDatePicker: (v) => set({ showEndDatePicker: v }),
    setShowEndTimePicker: (v) => set({ showEndTimePicker: v }),
  }));
}
