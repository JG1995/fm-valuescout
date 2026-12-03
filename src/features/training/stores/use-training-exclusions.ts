import { create } from "zustand";

const none: ReadonlySet<number> = new Set();

type TrainingExclusionsState = {
  /** The save, snapshot, and managed club the players were unticked in. */
  context: string | null;
  unticked: ReadonlySet<number>;
  /** Changes the unticked players of `context`, forgetting any other context's. */
  updateUnticked: (
    context: string,
    update: (previous: ReadonlySet<number>) => ReadonlySet<number>,
  ) => void;
};

/**
 * The players the user unticked in the Training workspace, so Apply never
 * takes back an exclusion when the workspace opens again. It lasts until the
 * context changes or the app restarts.
 */
export const useTrainingExclusions = create<TrainingExclusionsState>((set) => ({
  context: null,
  unticked: none,
  updateUnticked: (context, update) =>
    set((state) => ({
      context,
      unticked: update(state.context === context ? state.unticked : none),
    })),
}));

/** The players unticked in `context`. */
export function useUnticked(context: string) {
  return useTrainingExclusions((state) =>
    state.context === context ? state.unticked : none,
  );
}
