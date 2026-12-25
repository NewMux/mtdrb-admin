import type { ReactNode } from "react";
import { m as motion } from "framer-motion";

/**
 * What a tab shows, fading in when it opens. Give it the tab as its `key`.
 *
 * The old tab goes at once. Letting it fade out first (AnimatePresence with mode="wait") can leave
 * the page on an old copy: something typed or pressed in the instant between the end of the fade
 * and React drawing the new tab was missing from it until the next change, so the search box said
 * one thing and the list under it another.
 */
export default function TabContent({ children }: { children: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
      {children}
    </motion.div>
  );
}
