import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Form and load state of the legacy event editor (`edit-event/[id]`). */
export interface EditEventState {
  title: string;
  description: string;
  location: string;
  startDate: Date;
  endDate: Date;
  price: string;
  maxAttendees: string;
  isOnline: boolean;
  coverImageUrl: string;
  showStartDatePicker: boolean;
  showEndDatePicker: boolean;
  isLoading: boolean;
  isFetching: boolean;
  isUploadingCover: boolean;
  setTitle: Setter<string>;
  setDescription: Setter<string>;
  setLocation: Setter<string>;
  setStartDate: Setter<Date>;
  setEndDate: Setter<Date>;
  setPrice: Setter<string>;
  setMaxAttendees: Setter<string>;
  setIsOnline: Setter<boolean>;
  setCoverImageUrl: Setter<string>;
  setShowStartDatePicker: Setter<boolean>;
  setShowEndDatePicker: Setter<boolean>;
  setIsLoading: Setter<boolean>;
  setIsFetching: Setter<boolean>;
  setIsUploadingCover: Setter<boolean>;
}

export const editEventStore = createScopedStore<EditEventState>(
  (set) => ({
    title: "",
    description: "",
    location: "",
    startDate: new Date(),
    endDate: new Date(),
    price: "",
    maxAttendees: "",
    isOnline: false,
    coverImageUrl: "",
    showStartDatePicker: false,
    showEndDatePicker: false,
    isLoading: false,
    isFetching: true,
    isUploadingCover: false,
    setTitle: fieldSetter(set, "title"),
    setDescription: fieldSetter(set, "description"),
    setLocation: fieldSetter(set, "location"),
    setStartDate: fieldSetter(set, "startDate"),
    setEndDate: fieldSetter(set, "endDate"),
    setPrice: fieldSetter(set, "price"),
    setMaxAttendees: fieldSetter(set, "maxAttendees"),
    setIsOnline: fieldSetter(set, "isOnline"),
    setCoverImageUrl: fieldSetter(set, "coverImageUrl"),
    setShowStartDatePicker: fieldSetter(set, "showStartDatePicker"),
    setShowEndDatePicker: fieldSetter(set, "showEndDatePicker"),
    setIsLoading: fieldSetter(set, "isLoading"),
    setIsFetching: fieldSetter(set, "isFetching"),
    setIsUploadingCover: fieldSetter(set, "isUploadingCover"),
  }),
  "editEventStore",
);
