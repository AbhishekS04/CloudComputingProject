import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Ghost, Danger, Plug, Wifi, TerminalSquare } from 'reicon-react';

/**
 * HardModeWarningModal
 * Confirmation gate before activating Cisco Packet Tracer style Hard Mode in Dummy Sim.
 */
export default function HardModeWarningModal({ open, onConfirm, onCancel }) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="hard-mode-gate"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/70 backdrop-blur-md"
          onClick={onCancel}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.92, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 8 }}
            transition={{ type: 'spring', stiffness: 360, damping: 28 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-rose-500/40 bg-[#14131A] text-neutral-100 shadow-2xl shadow-rose-950/50 overflow-hidden"
          >
            {/* Warning Banner Strip */}
            <div className="flex items-center justify-between px-5 py-3.5 bg-gradient-to-r from-rose-950/90 via-rose-900/60 to-amber-950/50 border-b border-rose-500/30">
              <div className="flex items-center gap-2.5">
                <span className="flex items-center justify-center w-8 h-8 rounded-xl bg-rose-500/20 border border-rose-400/40 text-rose-400">
                  <Ghost size={18} />
                </span>
                <div>
                  <div className="text-[10px] font-mono uppercase tracking-[0.18em] text-rose-300/90 font-bold">
                    Packet Tracer Protocol
                  </div>
                  <h3 className="text-sm font-bold text-white leading-tight">
                    IT Clearance Required
                  </h3>
                </div>
              </div>
              <Danger size={18} className="text-amber-400 shrink-0" />
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3.5 py-2.5 text-xs leading-relaxed text-rose-200">
                <span className="font-bold text-white">Warning:</span> You have to be an IT guy to do this.
                All autopilot controls will be locked and every server starts completely powered off.
              </div>

              <ul className="space-y-2.5 text-xs text-neutral-300">
                <li className="flex items-start gap-2.5">
                  <span className="mt-0.5 p-1 rounded-lg bg-amber-500/15 text-amber-400 shrink-0">
                    <Plug size={13} />
                  </span>
                  <span>
                    <strong className="text-white">Wire & Power Up:</strong> Connect every plug to its socket on the canvas to bring lights &amp; device power online.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="mt-0.5 p-1 rounded-lg bg-sky-500/15 text-sky-400 shrink-0">
                    <Wifi size={13} />
                  </span>
                  <span>
                    <strong className="text-white">Configure via CLI:</strong> Click any server to open the floating terminal — connect Wi-Fi and bring each VM interface up.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="mt-0.5 p-1 rounded-lg bg-emerald-500/15 text-emerald-400 shrink-0">
                    <TerminalSquare size={13} />
                  </span>
                  <span>
                    <strong className="text-white">Manual Dispatch Only:</strong> Send traffic exclusively via CLI commands like{' '}
                    <code className="px-1.5 py-0.5 rounded bg-white/10 text-emerald-300 font-mono text-[10.5px]">
                      ping -c 4 198.51.100.10 round_robin --burst
                    </code>
                  </span>
                </li>
              </ul>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.08]">
                <button
                  type="button"
                  onClick={onCancel}
                  className="h-9 px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-medium text-neutral-300 cursor-pointer transition-colors"
                >
                  Back to Safe Mode
                </button>
                <button
                  type="button"
                  onClick={onConfirm}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 active:scale-[0.98] text-white text-xs font-bold shadow-lg shadow-rose-900/40 cursor-pointer transition-all"
                >
                  <Ghost size={14} />
                  <span>I Know Networking — Enter</span>
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
