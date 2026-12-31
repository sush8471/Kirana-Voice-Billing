"use client";

import React, { useEffect, useMemo, useState } from "react";
import { MicIcon } from "@/components/Icons";

interface VoiceRecorderProps {
  recording: boolean;
  disabled?: boolean;
  onStart?: () => void;
  onStop?: (duration: number) => void;
  level?: number;
  mainLabel?: string;
  subLabel?: string;
  className?: string;
}

interface VoiceVisualizerProps {
  active: boolean;
  level?: number;
  visualizerBars?: number;
  className?: string;
}

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

function buildBarHeights(count: number): number[] {
  return Array.from({ length: count }, (_, i) => {
    const hash = Math.sin((i + 1) * 12.9898) * 43758.5453;
    const fraction = hash - Math.floor(hash);
    return 25 + fraction * 75;
  });
}

export function VoiceVisualizer({
  active,
  level = 0,
  visualizerBars = 24,
  className,
}: VoiceVisualizerProps) {
  const barHeights = useMemo(
    () => buildBarHeights(visualizerBars),
    [visualizerBars],
  );
  const clampedLevel = Math.max(0, Math.min(1, level));

  return (
    <div
      className={`flex h-4 items-center justify-center gap-px ${
        className ?? ""
      }`}
      aria-hidden="true"
    >
      {barHeights.map((h, i) => (
        <span
          key={i}
          className={`flex-1 min-w-px max-w-[3px] rounded-full transition-[height] duration-100 ease-out ${
            active ? "bg-danger/70" : "bg-line"
          }`}
          style={{
            height: active
              ? `${Math.max(15, h * (0.35 + 0.65 * clampedLevel))}%`
              : "20%",
          }}
        />
      ))}
    </div>
  );
}

export function VoiceRecorder({
  recording,
  disabled = false,
  onStart,
  onStop,
  level = 0,
  mainLabel = "Hold to speak",
  subLabel = "बोलने के लिए दबाए रखें",
  className,
}: VoiceRecorderProps) {
  const [time, setTime] = useState(0);

  useEffect(() => {
    if (!recording) return;
    const intervalId = setInterval(() => {
      setTime((t) => t + 1);
    }, 1000);
    return () => clearInterval(intervalId);
  }, [recording]);

  const handleStart = () => {
    if (disabled || recording) return;
    setTime(0);
    onStart?.();
  };

  const clampedLevel = Math.max(0, Math.min(1, level));

  const handleStop = () => {
    onStop?.(time);
  };

  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={recording ? "Release to add items" : mainLabel}
      title={`${mainLabel} · ${subLabel}`}
      onPointerDown={(e) => {
        if (disabled) return;
        if (e.pointerType === "mouse" && e.button !== 0) return;
        e.preventDefault();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Pointer capture is optional.
        }
        handleStart();
      }}
      onPointerUp={(e) => {
        e.preventDefault();
        handleStop();
      }}
      onPointerCancel={handleStop}
      onKeyDown={(e) => {
        if (disabled) return;
        if ((e.key === " " || e.key === "Enter") && !e.repeat) {
          e.preventDefault();
          handleStart();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          handleStop();
        }
      }}
      style={
        recording
          ? {
              boxShadow: `0 0 0 ${Math.round(4 + clampedLevel * 10)}px rgba(185,28,28,0.22)`,
            }
          : undefined
      }
      className={`w-14 h-14 shrink-0 rounded-full grid place-items-center select-none touch-none transition-all active:scale-[0.96] disabled:bg-line disabled:text-muted ${
        recording
          ? "bg-danger text-white"
          : "bg-brand text-white shadow-sm hover:bg-brand-dark"
      } ${className ?? ""}`}
    >
      {recording ? (
        <span className="font-mono text-[11px] font-bold tabular-nums leading-none">
          {formatTime(time)}
        </span>
      ) : (
        <MicIcon className="w-6 h-6" />
      )}
    </button>
  );
}
