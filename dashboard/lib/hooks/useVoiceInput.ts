"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { transcribeAudio } from "@/lib/api";
import { classifyMicError, MAX_RECORD_MS, MIN_RECORD_MS, pickRecorderMime } from "@/lib/voice";

/** `requesting` = the browser is asking the user for microphone permission. */
export type VoiceState = "idle" | "requesting" | "recording" | "transcribing";

/**
 * Push-to-talk style voice input: record from the microphone, transcribe on the
 * server (local whisper), and hand the text to `onTranscript`.
 */
export function useVoiceInput(onTranscript: (text: string) => void) {
  const [state, setState] = useState<VoiceState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const cancelledRef = useRef(false);
  const timersRef = useRef<{ tick?: ReturnType<typeof setInterval>; max?: ReturnType<typeof setTimeout> }>({});
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0); // bumps on cancel/unmount so a late permission grant is discarded
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  const releaseMic = useCallback(() => {
    const { tick, max } = timersRef.current;
    if (tick) clearInterval(tick);
    if (max) clearTimeout(max);
    timersRef.current = {};
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  // null until mounted: the server can't know, and the first browser render has to match it.
  const [supported, setSupported] = useState<boolean | null>(null);
  useEffect(() => {
    setSupported(typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia);
  }, []);

  const start = useCallback(async () => {
    if (state !== "idle") return;
    setError(null);

    if (typeof window !== "undefined" && !window.isSecureContext) {
      setError(classifyMicError(null, false).message);
      return;
    }
    if (!supported) {
      setError(classifyMicError({ name: "UnsupportedError" }).message);
      return;
    }

    const requestId = ++requestIdRef.current;
    setState("requesting"); // the browser may be showing a permission prompt; tell the user
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      });
    } catch (err) {
      if (requestId === requestIdRef.current && mountedRef.current) {
        setState("idle");
        setError(classifyMicError(err).message);
      }
      return;
    }
    if (requestId !== requestIdRef.current || !mountedRef.current) {
      // cancelled (or unmounted) while the permission prompt was open
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    streamRef.current = stream;
    chunksRef.current = [];
    cancelledRef.current = false;

    const mimeType = pickRecorderMime((t) => MediaRecorder.isTypeSupported(t));
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    } catch (err) {
      releaseMic();
      setState("idle");
      setError(classifyMicError(err).message);
      return;
    }
    recorderRef.current = recorder;

    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunksRef.current.push(e.data);
    };
    recorder.onstop = async () => {
      const heldFor = Date.now() - startedAtRef.current;
      const type = recorder.mimeType || mimeType || "audio/webm";
      releaseMic();
      recorderRef.current = null;
      if (cancelledRef.current || !mountedRef.current) {
        if (mountedRef.current) setState("idle");
        return;
      }
      if (heldFor < MIN_RECORD_MS) {
        setState("idle");
        setError("That was too short. Hold the button and speak.");
        return;
      }
      const blob = new Blob(chunksRef.current, { type });
      setState("transcribing");
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const { text } = await transcribeAudio(blob, controller.signal);
        if (!mountedRef.current) return;
        if (!text.trim()) setError("I didn't catch that. Try again a little closer to the microphone.");
        else onTranscriptRef.current(text.trim());
      } catch (err) {
        if ((err as Error).name !== "AbortError" && mountedRef.current) setError((err as Error).message);
      } finally {
        abortRef.current = null;
        if (mountedRef.current) setState("idle");
      }
    };

    startedAtRef.current = Date.now();
    setElapsedMs(0);
    recorder.start();
    setState("recording");
    timersRef.current.tick = setInterval(() => setElapsedMs(Date.now() - startedAtRef.current), 200);
    timersRef.current.max = setTimeout(() => {
      if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    }, MAX_RECORD_MS);
  }, [state, supported, releaseMic]);

  /** Finish recording and transcribe. */
  const stop = useCallback(() => {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }, []);

  /** Throw the recording (or an in-flight transcription) away. */
  const cancel = useCallback(() => {
    requestIdRef.current += 1; // also abandons a pending permission request
    cancelledRef.current = true;
    abortRef.current?.abort();
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    else {
      releaseMic();
      setState("idle");
    }
  }, [releaseMic]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
      cancelledRef.current = true;
      abortRef.current?.abort();
      if (recorderRef.current && recorderRef.current.state !== "inactive") recorderRef.current.stop();
      releaseMic();
    };
  }, [releaseMic]);

  return { state, error, elapsedMs, supported, start, stop, cancel, clearError: () => setError(null) };
}
