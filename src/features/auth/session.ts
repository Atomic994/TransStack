import type { PinChange } from "../../../shared/pinnedModels";
import { useOutletContext } from "react-router-dom";
import type { Palette } from "@/lib/appearance";
import type { Identity, Preferences } from "../../../shared/contracts";

export interface SessionContext {
  user: Identity;
  prefs: Preferences;
  save: (update: Partial<Preferences>, palette?: Palette, pin?: PinChange) => Promise<void>;
  end: () => void;
  reloadSite: () => void;
  reloadPreferences: () => void;
}
export const useSession = () => useOutletContext<SessionContext>();
