/**
 * AITrainer.tsx
 *
 * Full-page "Train AI" studio — the Teachable-Machine-style workspace for
 * training an in-house image classifier (plus Text / Audio / Pose / Numbers
 * tabs). Previously this lived in a fixed-overlay modal (AITrainerModal);
 * it now has its own route so it behaves like a real page (own URL, back
 * button, no backdrop) instead of a dialog stacked on top of the editor.
 */
import { useState, useRef, useCallback, useEffect } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  X,
  Plus,
  Brain,
  Loader2,
  Video,
  Upload,
  ChevronDown,
  RotateCcw,
  Download,
  FolderOpen,
  Copy,
  Check,
  PackageOpen,
  Save,
  AlertTriangle,
  ImagePlus,
  MoreVertical,
  Trash2,
  BarChart3,
  Pencil,
} from 'lucide-react';
import { aiEngine, type TrainingConfig, DEFAULT_TRAINING_CONFIG } from '../lib/ai-engine';
import { audioTrainerEngine } from '../lib/audio-trainer-engine';
import { poseTrainerEngine } from '../lib/pose-trainer-engine';
import { handTrainerEngine } from '../lib/hand-trainer-engine';
import { usePreferencesStore } from '../stores/preferences.store';
import { useAIStore } from '../stores/ai.store';
import { useEditorStore } from '../stores/editor.store';
import { TextTrainerModal } from '../components/editor/TextTrainerModal';
import { AudioTrainerTab } from '../components/editor/AudioTrainerTab';
import { HandTrainerTab, PoseTrainerTab } from '../components/editor/PoseTrainerTab';
import { TabularTrainerTab } from '../components/editor/TabularTrainerTab';
import { CartoonRocket } from '../components/illustrations/CartoonRocket';
import { RobotMascot } from '../components/illustrations/RobotMascot';
import confetti from 'canvas-confetti';
import { saveFile } from '../lib/save-file';

/**
 * Draws the current frame of a video/image into a square JPEG thumbnail.
 *
 * 72px was the old size — fine for a tiny chip, but the sample grid renders
 * each tile much wider than that (it's `w-full` in a 4-column grid), so the
 * browser was upscaling a 72px source ~3-4x and every thumbnail came out
 * blurry. 240px covers that grid at any reasonable viewport width.
 */
function captureThumbnail(source: HTMLVideoElement | HTMLImageElement, size = 240): string {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const sw = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const sh = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!sw || !sh) return '';
  const side = Math.min(sw, sh);
  const sx = (sw - side) / 2;
  const sy = (sh - side) / 2;
  ctx.drawImage(source, sx, sy, side, side, 0, 0, size, size);
  return canvas.toDataURL('image/jpeg', 0.85);
}

type TrainerTab = 'image' | 'text' | 'audio' | 'pose' | 'hand' | 'numbers';

const ALL_TABS: Array<{ id: TrainerTab; label: string }> = [
  { id: 'image', label: 'Image' },
  { id: 'text', label: 'Text' },
  { id: 'audio', label: 'Audio' },
  { id: 'pose', label: 'Pose' },
  { id: 'hand', label: 'Hand' },
  { id: 'numbers', label: 'Numbers' },
];

const TAB_IDS = ALL_TABS.map((t) => t.id);

function parseTrainerTab(value: string | null): TrainerTab | null {
  return value && (TAB_IDS as string[]).includes(value) ? (value as TrainerTab) : null;
}

export default function AITrainer() {
  const navigate = useNavigate();
  const { id: projectId } = useParams<{ id?: string }>();
  const [searchParams] = useSearchParams();
  // No `engine` param means this project has no hardware/software editor to go
  // back to — it was started directly from the Dashboard's AI card. "Leave"
  // then means the Dashboard, not an Editor route that was never visited.
  const backEngine = searchParams.get('engine');
  /**
   * An AI project is created with a starting modality (Image, Audio, ...).
   * It only decides which tab opens first — every tab stays available, as it
   * is for a hardware/software project using "Train AI". The choice arrives
   * on the URL right after creation (`?kind=`) and from the project's saved
   * `aiTab` on every later open.
   */
  const urlKind = parseTrainerTab(searchParams.get('kind'));
  // `loadProject` (below) swallows its own errors, so a failed fetch would
  // otherwise leave the store empty forever — and the "which tab first?" gate
  // waiting on it. Track that it settled without landing, and fall back to the
  // studio rather than an endless spinner.
  const [projectLoadFailed, setProjectLoadFailed] = useState(false);
  const storeProjectId = useEditorStore((s) => s.projectId);
  // The store only describes *this* project once its load has landed.
  const projectStateReady = !projectId || storeProjectId === projectId;
  /**
   * The route names a project the store has not produced yet. Until it lands,
   * `blockXml` and the engines still describe whatever was open before, so
   * saving would write an empty workspace over this project's saved model and
   * importing would be wiped by the load that follows. Both are gated on it.
   */
  const isProjectSettling = !!projectId && !projectStateReady && !projectLoadFailed;
  // Opening a saved project by URL: hold off on picking a trainer (and on
  // loading the image model) until we know which one this project is for.
  const isAwaitingKind = isProjectSettling && !urlKind;

  const goToEditorNow = useCallback(() => {
    if (!backEngine) {
      navigate('/dashboard');
      return;
    }
    navigate(
      projectId ? `/editor/${projectId}?engine=${backEngine}` : `/editor?engine=${backEngine}`,
    );
  }, [navigate, projectId, backEngine]);

  // AITrainer never fetches a project itself — it reads/writes through the
  // shared editor store (`saveProject`, `blockXml`). When reached from the
  // Editor's "Train AI" button that store is already loaded with the right
  // project. When reached directly (e.g. the Dashboard's AI card, or a
  // bookmarked /ai-trainer/:id URL), it isn't, so Save would silently create a
  // second, duplicate project instead of updating this one. Loading here too
  // — guarded so it's a no-op once the store already matches — fixes both.
  useEffect(() => {
    if (!projectId) return;
    setProjectLoadFailed(false);
    if (useEditorStore.getState().projectId === projectId) return;
    let cancelled = false;
    void useEditorStore
      .getState()
      .loadProject(projectId)
      .catch((err: unknown) => console.error('Failed to load project:', err))
      .finally(() => {
        if (!cancelled && useEditorStore.getState().projectId !== projectId) {
          setProjectLoadFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  // Leaving AI Studio must clear the shared editor store — otherwise its
  // stale projectId/board='ai' linger for whichever page mounts next (e.g.
  // the Editor page after creating an unrelated Hardware/Software project),
  // which reads them before its own fetch resolves and gets redirected
  // straight back into this old AI project instead of the new one.
  useEffect(() => {
    return () => {
      useEditorStore.getState().resetEditor();
    };
  }, []);

  const [activeTab, setActiveTab] = useState<TrainerTab>(() => urlKind ?? 'image');
  const [classes, setClasses] = useState<string[]>(() => {
    // Image tab only reads image-specific class names.
    const saved = useAIStore.getState().savedImageClasses;
    if (saved && saved.length > 0) return saved;
    const labels = useAIStore.getState().classLabels.filter((l) => !l.startsWith('text:'));
    return labels.length > 0 ? labels : ['Class 1', 'Class 2'];
  });
  const [newClassName, setNewClassName] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  /**
   * MobileNet is downloading in the background. Distinct from `isLoading`,
   * which still blocks the page for an import — this one must not, because
   * blocking here is exactly what made opening an Image/Video project feel
   * slow while Audio/Pose/Text/Numbers (which load their engines on first
   * use, after their UI is already on screen) opened instantly.
   */
  const [isModelWarming, setIsModelWarming] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('');
  const [editingClass, setEditingClass] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [isCapturing, setIsCapturing] = useState<string | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Explicit "Train Model" step (Teachable-Machine parity). Our classifier is
  // a live KNN — every recorded sample is already usable the instant it's
  // captured — but TM's UX gates Preview behind a discrete Train action, and
  // that gate is genuinely useful here too: it stops a student from judging
  // "Preview" on a half-recorded class, and it forces a fresh warm-up
  // inference so the first live prediction isn't the one paying WebGL's
  // kernel-compile cost.
  const [isTrained, setIsTrained] = useState(false);
  const [isTrainingModel, setIsTrainingModel] = useState(false);
  const [showUnderTheHood, setShowUnderTheHood] = useState(false);

  // Full thumbnail history per class (session-only, never uploaded) — kept
  // uncapped and in the exact same order samples were added to the KNN
  // classifier, so a thumbnail's array index always matches its row in the
  // classifier's dataset. That's what makes per-sample delete safe.
  const [sampleThumbnails, setSampleThumbnails] = useState<Record<string, string[]>>({});
  // Which class's full sample gallery is currently open in the modal.
  const [galleryClass, setGalleryClass] = useState<string | null>(null);

  // Camera selection — only shown once we know there's more than one.
  const [availableCameras, setAvailableCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [isSwitchingCamera, setIsSwitchingCamera] = useState(false);

  // "Test with a photo" — a one-shot classification in the Preview panel,
  // independent of the continuous live-webcam test loop.
  const [isTestingFile, setIsTestingFile] = useState(false);
  const [inputMode, setInputMode] = useState<'webcam' | 'file'>('webcam');
  const [showPreviewInput, setShowPreviewInput] = useState(true);
  const [showPreviewOutput, setShowPreviewOutput] = useState(true);

  // Save-before-leaving guard. Recorded samples live only in the in-memory
  // KNN classifier until the project is explicitly saved (from here or from
  // the Editor) — so if a student records a class and then navigates away
  // or closes the tab, that work is gone unless we catch it first.
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [isSavingAI, setIsSavingAI] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  const goBackToEditor = useCallback(() => {
    if (hasUnsavedChanges) {
      setShowLeaveConfirm(true);
    } else {
      goToEditorNow();
    }
  }, [hasUnsavedChanges, goToEditorNow]);

  const [trainingConfig, setTrainingConfig] = useState<TrainingConfig>({
    ...DEFAULT_TRAINING_CONFIG,
  });
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<Record<string, string>>({});
  const [isExporting, setIsExporting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [showExportCode, setShowExportCode] = useState(false);
  const [snippetCopied, setSnippetCopied] = useState(false);

  // The processing video (fed to MobileNet for both capture and inference).
  const videoRef = useRef<HTMLVideoElement>(null);
  // A second <video> in the Preview panel, sharing the same MediaStream —
  // this is what makes recording and previewing feel like two independent
  // camera views, the way Teachable Machine presents them.
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const outputVideoRef = useRef<HTMLVideoElement>(null);
  const [webcamClass, setWebcamClass] = useState<string | null>(null);
  const [menuClass, setMenuClass] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{
    kind: 'class' | 'pictures';
    name: string;
  } | null>(null);
  const captureIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const importZipRef = useRef<HTMLInputElement | null>(null);
  const testFileRef = useRef<HTMLInputElement | null>(null);

  const {
    isModelLoaded,
    isWebcamActive,
    exampleCounts,
    currentPrediction,
    confidences,
    updateTrainingState,
    setModelLoaded,
    setWebcamActive,
    setPredicting,
    updatePrediction,
    clearPrediction,
    savedTab,
    savedImageClasses,
    savedThumbnails,
    classLabels,
    imageModelLoaded,
  } = useAIStore();

  const projectTitle = useEditorStore((s) => s.projectTitle);
  const setProjectTitle = useEditorStore((s) => s.setProjectTitle);

  // Restore active tab if saved in project (a new AI project saves the
  // modality it was created for, so that tab opens first).
  useEffect(() => {
    if (savedTab) setActiveTab(savedTab);
  }, [savedTab]);

  // Restore sample thumbnails if saved in project. Replace (don't merge) so
  // a new/empty project cannot keep the previous project's thumbs.
  useEffect(() => {
    if (savedThumbnails && Object.keys(savedThumbnails).length > 0) {
      setSampleThumbnails({ ...savedThumbnails });
    } else {
      setSampleThumbnails({});
    }
  }, [savedThumbnails]);

  // Restore IMAGE class names when project metadata loads.
  // Do NOT mark trained from sample counts alone — that made "Model Trained"
  // appear before the student clicked Train Model. Trained state comes only
  // from an explicit Train click or a restored imageModelLoaded flag.
  useEffect(() => {
    const nonText = classLabels.filter((l) => !l.startsWith('text:'));
    const imageClasses = useAIStore.getState().savedImageClasses;
    const candidateClasses =
      imageClasses && imageClasses.length > 0 ? imageClasses : nonText.length > 0 ? nonText : null;
    if (candidateClasses && candidateClasses.length > 0) {
      setClasses(candidateClasses);
    } else {
      setClasses(['Class 1', 'Class 2']);
    }
  }, [savedTab, classLabels, savedImageClasses, imageModelLoaded]);

  // Mirror store flag both ways — project switch clears imageModelLoaded via
  // resetAllAIState; local isTrained must clear too (same mounted route).
  useEffect(() => {
    setIsTrained(!!imageModelLoaded);
  }, [imageModelLoaded]);

  const syncTrainingState = useCallback(() => {
    const counts = aiEngine.getExampleCounts();
    const labels = aiEngine.getClassLabels();
    const allLabels = [...new Set([...classes, ...labels])];

    const textLabels = useAIStore.getState().classLabels.filter((l) => l.startsWith('text:'));
    const textCounts: Record<string, number> = {};
    for (const l of textLabels) {
      textCounts[l] = useAIStore.getState().exampleCounts[l] ?? 0;
    }

    updateTrainingState([...allLabels, ...textLabels], { ...counts, ...textCounts });
  }, [classes, updateTrainingState]);

  // Any data-mutating action invalidates the current "trained" state, same
  // as Teachable Machine prompting "Train again" once samples change — and
  // marks the page dirty so leaving prompts a save.
  const invalidateTraining = useCallback(() => {
    setIsTrained(false);
    // Samples changed — the previously restored/saved model is no longer current.
    useAIStore.getState().setImageModelLoaded(false);
    setHasUnsavedChanges(true);
    if (isTesting) {
      aiEngine.stopPredicting();
      setPredicting(false);
      clearPrediction();
      setIsTesting(false);
    }
  }, [isTesting, setPredicting, clearPrediction]);

  useEffect(() => {
    if (activeTab !== 'image') return;
    // Still resolving which trainer this project wants — loading MobileNet now
    // would download ~17MB for a project that may well be Audio or Numbers.
    if (isAwaitingKind) return;

    const initEngine = async () => {
      if (aiEngine.isInitialised) {
        setModelLoaded(true);
        return;
      }
      setIsModelWarming(true);
      setError(null);
      try {
        await aiEngine.init();
        setModelLoaded(true);
      } catch (err) {
        setError(`Failed to load AI model: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setIsModelWarming(false);
      }
    };

    void initEngine();
  }, [activeTab, isAwaitingKind, setModelLoaded]);

  // Cleanup image-tab resources when switching to another tab.
  useEffect(() => {
    if (activeTab !== 'image') {
      if (isTesting) {
        aiEngine.stopPredicting();
        setPredicting(false);
        clearPrediction();
        setIsTesting(false);
      }
      if (isWebcamActive) {
        aiEngine.stopWebcam();
        setWebcamActive(false);
      }
    }
  }, [activeTab, isTesting, isWebcamActive, setPredicting, clearPrediction, setWebcamActive]);

  // Stop the camera and any running capture/test loop when leaving the page
  // entirely — mirrors the old modal's onClose discipline, so ScratchEngine's
  // own hidden <video> can grab the webcam cleanly next time a program runs.
  useEffect(() => {
    return () => {
      if (captureIntervalRef.current) clearInterval(captureIntervalRef.current);
      aiEngine.stopPredicting();
      aiEngine.stopWebcam();
      setWebcamActive(false);
      setPredicting(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mirror the shared MediaStream into the Preview panel's own <video>.
  useEffect(() => {
    if (isWebcamActive && aiEngine.stream) {
      for (const el of [previewVideoRef.current, outputVideoRef.current]) {
        if (!el) continue;
        el.srcObject = aiEngine.stream;
        void el.play().catch(() => {});
      }
    }
  }, [isWebcamActive, webcamClass, inputMode, showPreviewInput]);

  // Close the sample gallery if its class was removed/reset elsewhere.
  useEffect(() => {
    if (galleryClass && !classes.includes(galleryClass)) {
      setGalleryClass(null);
    }
  }, [classes, galleryClass]);

  // Warn on tab close / refresh, same as the Editor page does for code edits.
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasUnsavedChanges) {
        e.preventDefault();
        e.returnValue =
          'You have trained samples that have not been saved. Are you sure you want to leave?';
        return e.returnValue as string;
      }
      return undefined;
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

  // Camera labels are only populated by the browser once permission has
  // been granted, so this is always called *after* a successful start.
  const refreshCameraList = useCallback(
    async (activeDeviceId?: string) => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const cams = devices.filter((d) => d.kind === 'videoinput');
        setAvailableCameras(cams);
        if (activeDeviceId) {
          setSelectedCameraId(activeDeviceId);
        } else if (cams[0] && !selectedCameraId) {
          setSelectedCameraId(cams[0].deviceId);
        }
      } catch {
        // Device enumeration isn't critical — fail silently.
      }
    },
    [selectedCameraId],
  );

  const handleStartWebcam = useCallback(async () => {
    // Deliberately not gated on the model: getUserMedia touches none of it,
    // and letting the camera (and its permission prompt) warm up while
    // MobileNet downloads is most of the wait, overlapped.
    if (!videoRef.current) return;
    try {
      setError(null);
      await aiEngine.startWebcam(videoRef.current, selectedCameraId || undefined);
      setWebcamActive(true);
      const track = aiEngine.stream?.getVideoTracks()[0];
      void refreshCameraList(track?.getSettings().deviceId);
      // A camera already held by another tab, window or app can hand back a
      // track that looks live but never delivers a frame — the student just
      // sees a black square with no error anywhere. videoWidth stays 0 in
      // that case (it is the stream's own size, not a CSS size), so check it
      // once the feed has had time to start and say what is actually wrong.
      window.setTimeout(() => {
        if (videoRef.current && videoRef.current.videoWidth === 0) {
          setError(
            'The camera turned on but is not sending any picture. It is usually open in another tab, window or app — close that one, then press Webcam again.',
          );
        }
      }, 2500);
    } catch (err) {
      setError(
        `Camera error: ${err instanceof Error ? err.message : String(err)}. Please allow camera access.`,
      );
    }
  }, [selectedCameraId, setWebcamActive, refreshCameraList]);

  const handleSwitchCamera = useCallback(
    async (deviceId: string) => {
      if (!videoRef.current || deviceId === selectedCameraId) return;
      setIsSwitchingCamera(true);
      setError(null);
      try {
        await aiEngine.switchWebcam(videoRef.current, deviceId);
        setSelectedCameraId(deviceId);
        if (previewVideoRef.current && aiEngine.stream) {
          previewVideoRef.current.srcObject = aiEngine.stream;
          void previewVideoRef.current.play().catch(() => {});
        }
      } catch (err) {
        setError(`Could not switch camera: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setIsSwitchingCamera(false);
      }
    },
    [selectedCameraId],
  );

  const handleStopWebcam = useCallback(() => {
    aiEngine.stopWebcam();
    aiEngine.stopPredicting();
    setWebcamActive(false);
    setPredicting(false);
    clearPrediction();
    setIsTesting(false);
  }, [setWebcamActive, setPredicting, clearPrediction]);

  const handleCaptureStart = useCallback(
    (className: string) => {
      if (!isWebcamActive || !videoRef.current) return;
      setIsCapturing(className);

      const capture = () => {
        if (!videoRef.current) return;
        try {
          aiEngine.addExample(videoRef.current, className);
          const thumb = captureThumbnail(videoRef.current);
          if (thumb) {
            setSampleThumbnails((prev) => ({
              ...prev,
              [className]: [...(prev[className] ?? []), thumb],
            }));
          }
          syncTrainingState();
          invalidateTraining();
        } catch {
          // Model may still be loading — ignore.
        }
      };

      void capture();
      captureIntervalRef.current = setInterval(() => void capture(), 200);
    },
    [isWebcamActive, syncTrainingState, invalidateTraining],
  );

  const handleCaptureStop = useCallback(() => {
    setIsCapturing(null);
    if (captureIntervalRef.current) {
      clearInterval(captureIntervalRef.current);
      captureIntervalRef.current = null;
    }
  }, []);

  const handleAddClass = useCallback(() => {
    const name = newClassName.trim() || `Class ${classes.length + 1}`;
    if (classes.includes(name)) return;
    setClasses((prev) => [...prev, name]);
    setNewClassName('');
    invalidateTraining();
  }, [newClassName, classes, invalidateTraining]);

  const handleRemoveClass = useCallback(
    (className: string) => {
      aiEngine.clearClass(className);
      setClasses((prev) => prev.filter((c) => c !== className));
      setSampleThumbnails((prev) => {
        const n = { ...prev };
        delete n[className];
        return n;
      });
      syncTrainingState();
      invalidateTraining();
    },
    [syncTrainingState, invalidateTraining],
  );

  const handleClearClass = useCallback(
    (className: string) => {
      aiEngine.clearClass(className);
      setSampleThumbnails((prev) => {
        const n = { ...prev };
        delete n[className];
        return n;
      });
      syncTrainingState();
      invalidateTraining();
    },
    [syncTrainingState, invalidateTraining],
  );

  // Deletes exactly one recorded sample instead of clearing the whole class —
  // the thumbnail array's index always matches the classifier's row order,
  // so this stays correct as long as both are only ever appended to in sync.
  const handleDeleteSample = useCallback(
    (className: string, index: number) => {
      aiEngine.removeExampleAt(className, index);
      setSampleThumbnails((prev) => ({
        ...prev,
        [className]: (prev[className] ?? []).filter((_, i) => i !== index),
      }));
      syncTrainingState();
      invalidateTraining();
    },
    [syncTrainingState, invalidateTraining],
  );

  const handleRenameClass = useCallback(
    (oldName: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed || trimmed === oldName) return;
      if (classes.includes(trimmed)) return;
      aiEngine.renameClass(oldName, trimmed);
      const nextClasses = classes.map((c) => (c === oldName ? trimmed : c));
      setClasses(nextClasses);
      useAIStore.getState().setSavedProjectAI({ imageClasses: nextClasses });
      setSampleThumbnails((prev) => {
        const n = { ...prev };
        if (n[oldName]) {
          n[trimmed] = n[oldName];
          delete n[oldName];
        }
        return n;
      });
      syncTrainingState();
    },
    [classes, syncTrainingState],
  );

  const handleImageUpload = useCallback(
    async (className: string, files: FileList) => {
      if (!files.length) return;
      const total = files.length;
      setUploadProgress((p) => ({ ...p, [className]: `0 / ${total}` }));

      for (let i = 0; i < total; i++) {
        const file = files[i]!;
        await new Promise<void>((resolve) => {
          const img = new Image();
          img.onload = () => {
            try {
              aiEngine.addExampleFromImage(img, className);
              const thumb = captureThumbnail(img);
              if (thumb) {
                setSampleThumbnails((prev) => ({
                  ...prev,
                  [className]: [...(prev[className] ?? []), thumb],
                }));
              }
            } catch {
              // Ignore individual failures; keep processing the batch.
            }
            URL.revokeObjectURL(img.src);
            setUploadProgress((p) => ({ ...p, [className]: `${i + 1} / ${total}` }));
            resolve();
          };
          img.onerror = () => {
            URL.revokeObjectURL(img.src);
            resolve();
          };
          img.src = URL.createObjectURL(file);
        });
      }

      syncTrainingState();
      invalidateTraining();
      setUploadProgress((p) => {
        const n = { ...p };
        delete n[className];
        return n;
      });
    },
    [syncTrainingState, invalidateTraining],
  );

  // The discrete "Train Model" action. For a KNN classifier there's no
  // gradient descent to run, but the step is still real: it validates the
  // dataset, runs one throwaway inference to force WebGL to compile its
  // shaders/kernels up front (so the *first* live prediction in Preview
  // isn't the slow one), and only then unlocks Preview — never a fake
  // progress bar with no work behind it.
  const handleTrainModel = useCallback(async () => {
    if (!videoRef.current || !isModelLoaded) return;
    setIsTrainingModel(true);
    setError(null);
    try {
      if (!isWebcamActive) await handleStartWebcam();
      await new Promise((r) => setTimeout(r, 250));
      if (videoRef.current && videoRef.current.readyState >= 2) {
        aiEngine.addExample(videoRef.current, '__warmup__');
        aiEngine.clearClass('__warmup__');
      }
      setIsTrained(true);
      useAIStore.getState().setImageModelLoaded(true);
      void confetti({
        particleCount: 70,
        spread: 65,
        origin: { y: 0.6 },
        colors: ['#FF6F61', '#E8584A', '#FFAB9E', '#ffffff'],
      });
      if (videoRef.current) {
        aiEngine.startPredicting(
          videoRef.current,
          (result) => updatePrediction(result.label, result.allConfidences),
          true,
          false,
          trainingConfig,
        );
        setPredicting(true);
        setIsTesting(true);
      }
    } catch (err) {
      setError(`Training failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsTrainingModel(false);
    }
  }, [isModelLoaded, isWebcamActive, handleStartWebcam]);

  const handleToggleTest = useCallback(() => {
    if (!videoRef.current || !isWebcamActive) return;

    if (isTesting) {
      aiEngine.stopPredicting();
      setPredicting(false);
      clearPrediction();
      setIsTesting(false);
    } else {
      aiEngine.startPredicting(
        videoRef.current,
        (result) => updatePrediction(result.label, result.allConfidences),
        true,
        false,
        trainingConfig,
      );
      setPredicting(true);
      setIsTesting(true);
    }
  }, [isWebcamActive, isTesting, trainingConfig, setPredicting, clearPrediction, updatePrediction]);

  useEffect(() => {
    if (isTesting && videoRef.current) {
      aiEngine.startPredicting(
        videoRef.current,
        (result) => updatePrediction(result.label, result.allConfidences),
        true,
        false,
        trainingConfig,
      );
    }
  }, [trainingConfig, isTesting, updatePrediction]);

  // One-shot "test with a photo" — classifies a single uploaded image
  // without touching the continuous live-webcam prediction loop.
  const handleTestWithFile = useCallback(
    async (file: File) => {
      setIsTestingFile(true);
      setError(null);
      try {
        const img = new Image();
        const loaded = await new Promise<HTMLImageElement>((resolve, reject) => {
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error('Could not read that image file.'));
          img.src = URL.createObjectURL(file);
        });
        const result = await aiEngine.predictFromImage(loaded, trainingConfig);
        URL.revokeObjectURL(loaded.src);
        if (result) {
          updatePrediction(result.label, result.allConfidences);
        } else {
          setError('Train the model on at least 2 classes before testing a photo.');
        }
      } catch (err) {
        setError(`Test failed: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setIsTestingFile(false);
      }
    },
    [trainingConfig, updatePrediction],
  );

  const handleResetAll = useCallback(() => {
    aiEngine.clearAll();
    setClasses(['Class 1', 'Class 2']);
    useAIStore.getState().setSavedProjectAI({ imageClasses: ['Class 1', 'Class 2'] });
    useAIStore.getState().setImageModelLoaded(false);
    setSampleThumbnails({});
    clearPrediction();
    syncTrainingState();
    invalidateTraining();
  }, [clearPrediction, syncTrainingState, invalidateTraining]);

  // Keep image class names in the store as the student edits them (without
  // touching audio/pose names).
  const imageClassesMount = useRef(true);
  useEffect(() => {
    if (activeTab !== 'image') return;
    if (imageClassesMount.current) {
      imageClassesMount.current = false;
      return;
    }
    useAIStore.getState().setSavedProjectAI({ imageClasses: classes });
  }, [classes, activeTab]);

  const handleExportZip = useCallback(async () => {
    setIsExporting(true);
    try {
      const dataset = await aiEngine.serializeDataset();
      const meta = JSON.stringify({ classes, exportedAt: new Date().toISOString(), version: 1 });
      const { default: JSZip } = await import('jszip');
      const zip = new JSZip();
      zip.file('dataset.json', dataset ?? '{}');
      zip.file('meta.json', meta);
      const blob = await zip.generateAsync({ type: 'blob' });
      await saveFile(blob, 'tinkergyan-ai-project.zip');
    } catch (err) {
      setError(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsExporting(false);
    }
  }, [classes]);

  const handleImportZip = useCallback(
    async (file: File) => {
      setIsImporting(true);
      try {
        const { default: JSZip } = await import('jszip');
        const zip = await JSZip.loadAsync(file);

        const datasetFile = zip.file('dataset.json');
        const metaFile = zip.file('meta.json');
        if (!datasetFile || !metaFile)
          throw new Error('Invalid project zip — missing dataset.json or meta.json.');

        const datasetStr = await datasetFile.async('string');
        const metaStr = await metaFile.async('string');
        const meta = JSON.parse(metaStr) as { classes: string[] };

        if (!aiEngine.isInitialised) {
          setIsLoading(true);
          setLoadingMessage('Loading AI engine...');
          await aiEngine.init();
          setModelLoaded(true);
          setIsLoading(false);
          setLoadingMessage('');
        }

        aiEngine.deserializeDataset(datasetStr);
        setClasses(meta.classes ?? ['Class 1', 'Class 2']);
        setSampleThumbnails({});
        syncTrainingState();
        invalidateTraining();
      } catch (err) {
        setError(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setIsImporting(false);
      }
    },
    [syncTrainingState, setModelLoaded, invalidateTraining],
  );

  const handleExportModel = useCallback(async () => {
    setIsExporting(true);
    try {
      const dataset = await aiEngine.serializeDataset();
      if (!dataset) {
        setError('No training data to export.');
        return;
      }
      const blob = new Blob([dataset], { type: 'application/json' });
      await saveFile(blob, 'tinkergyan-model-dataset.json');
      setShowExportCode(true);
    } catch (err) {
      setError(`Model export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsExporting(false);
    }
  }, []);

  // A cheap fingerprint of everything Save would write. `hasUnsavedChanges`
  // used to be flipped only by Image-tab actions, so recording audio, poses or
  // text sentences never marked the project as changed — no unsaved dot, no
  // leave warning, and nothing for an auto-save to act on.
  const lastSavedSigRef = useRef<string | null>(null);
  const computeSignature = useCallback(() => {
    const ai = useAIStore.getState();
    return JSON.stringify([
      projectTitle,
      classes,
      aiEngine.isInitialised ? aiEngine.getExampleCounts() : null,
      audioTrainerEngine.isInitialised ? audioTrainerEngine.getExampleCounts() : null,
      poseTrainerEngine.isInitialised ? poseTrainerEngine.getExampleCounts() : null,
      handTrainerEngine.isInitialised ? handTrainerEngine.getExampleCounts() : null,
      ai.savedAudioClasses,
      ai.savedPoseClasses,
      ai.savedHandClasses,
      ai.savedTextData,
    ]);
  }, [projectTitle, classes]);

  // Persists the trained KNN dataset into the project's saved blockState —
  // the same mechanism the Editor's own Save button uses, so a model
  // trained here survives a refresh or a closed tab.
  const handleSaveAI = useCallback(async () => {
    // Never write this project's model into whatever the shared editor store
    // happens to hold. The two diverge when the project load is still in
    // flight or failed, and saveProject() PATCHes the store's id — or POSTs a
    // brand-new project when it is null. Either way the model lands in a
    // project the student is not looking at. Refuse instead of guessing, and
    // do not reload here: that would discard the samples just recorded.
    if (projectId && useEditorStore.getState().projectId !== projectId) {
      setError(
        'This project is still opening, so saving now could write to the wrong project. Wait a moment and press Save again.',
      );
      return;
    }
    setIsSavingAI(true);
    setError(null);
    // Taken before writing, so anything recorded while the save is in flight
    // still counts as unsaved afterwards.
    const signatureAtStart = computeSignature();
    try {
      const { blockXml, saveProject } = useEditorStore.getState();

      // Trim thumbnails per class (max 20) to keep JSON size compact and well under limits
      const compactThumbs: Record<string, string[]> = {};
      for (const [cls, thumbs] of Object.entries(sampleThumbnails)) {
        compactThumbs[cls] = thumbs.slice(0, 20);
      }

      const store = useAIStore.getState();
      // Parent `classes` is Image-only. Always persist each modality from its
      // own store field so Save on Audio/Pose cannot write Image names into
      // aiAudioClasses / aiPoseClasses.
      if (activeTab === 'image') {
        store.setSavedProjectAI({ imageClasses: classes });
      }
      const latest = useAIStore.getState();
      await saveProject(blockXml, {
        tab: activeTab,
        classes: latest.savedImageClasses ?? undefined,
        audioClasses: latest.savedAudioClasses ?? undefined,
        poseClasses: latest.savedPoseClasses ?? undefined,
        handClasses: latest.savedHandClasses ?? undefined,
        thumbnails: compactThumbs,
        textData: latest.savedTextData ?? undefined,
      });
      lastSavedSigRef.current = signatureAtStart;
      setHasUnsavedChanges(false);
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 2000);
    } catch (err) {
      setError(`Save failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsSavingAI(false);
    }
  }, [activeTab, classes, sampleThumbnails, projectId, computeSignature]);

  // The poll below must not restart (and re-baseline) every time a class is
  // renamed, so it calls the latest computeSignature through a ref.
  const computeSignatureRef = useRef(computeSignature);
  computeSignatureRef.current = computeSignature;

  // Detect changes made in ANY tab. The first reading after the project has
  // finished opening (and its saved samples have been restored) is the
  // baseline; later differences mean unsaved work.
  useEffect(() => {
    lastSavedSigRef.current = null;
    let settled = false;
    const settleTimer = setTimeout(() => {
      settled = true;
    }, 2500);
    const poll = setInterval(() => {
      const editor = useEditorStore.getState();
      if (editor.isLoading || (projectId && editor.projectId !== projectId)) return;
      const sig = computeSignatureRef.current();
      if (!settled) {
        lastSavedSigRef.current = sig;
        return;
      }
      if (lastSavedSigRef.current === null) lastSavedSigRef.current = sig;
      if (sig !== lastSavedSigRef.current) setHasUnsavedChanges(true);
    }, 1000);
    return () => {
      clearTimeout(settleTimer);
      clearInterval(poll);
    };
  }, [projectId]);

  // Auto-save, honouring the Auto Save switch in Settings. Waits 5 s after the
  // last change (same as the Editor) so a burst of recording is one save.
  const autoSaveEnabled = usePreferencesStore((s) => s.autoSave);
  useEffect(() => {
    void usePreferencesStore.getState().ensureLoaded();
  }, []);
  useEffect(() => {
    // Only ever auto-save INTO an existing project — creating a new one is a
    // deliberate act (the Save button), not something to do behind the scenes.
    if (!projectId || !hasUnsavedChanges || !autoSaveEnabled || isSavingAI) return;
    const timer = setTimeout(() => {
      if (!usePreferencesStore.getState().autoSave) return;
      void handleSaveAI();
    }, 5000);
    return () => clearTimeout(timer);
  }, [
    projectId,
    hasUnsavedChanges,
    autoSaveEnabled,
    isSavingAI,
    handleSaveAI,
    classes,
    projectTitle,
  ]);

  const handleSaveAndLeave = useCallback(async () => {
    await handleSaveAI();
    setShowLeaveConfirm(false);
    goToEditorNow();
  }, [handleSaveAI, goToEditorNow]);

  const handleDiscardAndLeave = useCallback(() => {
    setShowLeaveConfirm(false);
    setHasUnsavedChanges(false);
    goToEditorNow();
  }, [goToEditorNow]);

  const totalSamples = classes.map((c) => exampleCounts[c] ?? 0).reduce((a, b) => a + b, 0);
  const trainedClassCount = classes.map((c) => exampleCounts[c] ?? 0).filter((c) => c > 0).length;
  const canTrain = trainedClassCount >= 2;
  const classSampleCounts = classes.map((c) => exampleCounts[c] ?? 0).filter((c) => c > 0);
  const minClassSamples = classSampleCounts.length > 0 ? Math.min(...classSampleCounts) : 0;
  const maxClassSamples = classSampleCounts.length > 0 ? Math.max(...classSampleCounts) : 0;
  // Warn when one class has far more samples — KNN will bias toward it.
  const isImbalanced =
    classSampleCounts.length >= 2 && maxClassSamples >= Math.max(8, minClassSamples * 2.5);
  // Progressive reveal: don't show Training until there's something to train on,
  // and don't show Preview until there's a model to test — a child staring at all
  // three panels at once (most of them inert) is the confusing part, not any one
  // panel itself.
  const showTraining = totalSamples > 0;
  const showPreview = isTrained;
  const visiblePanels = 1 + (showTraining ? 1 : 0) + (showPreview ? 1 : 0);
  const gridCols =
    visiblePanels === 1
      ? 'grid-cols-[minmax(0,1fr)]'
      : visiblePanels === 2
        ? 'grid-cols-1 md:grid-cols-[minmax(0,1fr)_280px]'
        : 'grid-cols-1 lg:grid-cols-[minmax(0,1fr)_280px_340px]';

  // Kid-friendly "How careful should it be?" — maps to the engine's threshold.
  const CAREFUL_LEVELS: Array<{ label: string; emoji: string; value: number; help: string }> = [
    {
      label: 'Quick',
      emoji: '🐢',
      value: 0.55,
      help: 'Guesses fast. It may guess wrong sometimes.',
    },
    {
      label: 'Just right',
      emoji: '⚖️',
      value: 0.65,
      help: 'A good mix. This is the recommended choice.',
    },
    { label: 'Very sure', emoji: '🎯', value: 0.8, help: 'Only guesses when it is really sure.' },
  ];
  const careLevel = CAREFUL_LEVELS.reduce((best, lvl) =>
    Math.abs(lvl.value - trainingConfig.predictionThreshold) <
    Math.abs(best.value - trainingConfig.predictionThreshold)
      ? lvl
      : best,
  ).label;

  // Output bar colours per class, in order.
  const CLASS_COLORS = ['#f59e0b', '#e11d48', '#10b981', '#6366f1', '#0ea5e9', '#a855f7'];

  const card =
    'bg-white dark:bg-[#1b1b33] rounded-xl shadow-[0_2px_12px_rgba(20,20,40,0.06)] dark:shadow-[0_2px_12px_rgba(0,0,0,0.35)] border border-slate-100 dark:border-white/5';
  const muted = 'text-slate-500 dark:text-white/50';
  const tile =
    'flex flex-col items-center justify-center gap-1.5 w-20 h-[72px] shrink-0 rounded-xl border border-[#FF6F61]/20 dark:border-[#FF6F61]/20 bg-[#FFEDEA] dark:bg-[#FF6F61]/15 text-[#FF6F61] dark:text-[#FFAB9E] hover:bg-[#FFDDD6] dark:hover:bg-[#FF6F61]/25 hover:border-[#FF6F61]/40 hover:scale-105 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:scale-100 transition-all';
  const primaryBtn =
    'bg-gradient-to-b from-[#FF7A6D] to-[#FF6F61] text-white shadow-[0_3px_10px_-2px_rgba(255,111,97,0.55)] hover:shadow-[0_5px_16px_-2px_rgba(255,111,97,0.65)] hover:-translate-y-0.5 active:translate-y-0 disabled:bg-none disabled:shadow-none disabled:translate-y-0 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 dark:disabled:bg-white/10 dark:disabled:text-white/30 transition-all';
  const grayBtn =
    'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-white/10 dark:text-white/80 dark:hover:bg-white/15 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-slate-100 dark:disabled:hover:bg-white/10 transition-colors';

  return (
    <div className="relative min-h-screen bg-[#F3EFEC] dark:bg-[#0f0f1e] text-slate-800 dark:text-white flex flex-col overflow-hidden">
      {/* Soft decorative colour, so the page doesn't read as a flat grey tool. */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden">
        <div className="absolute -top-24 -right-24 w-[420px] h-[420px] rounded-full bg-[#FF6F61]/10 dark:bg-[#FF6F61]/10 blur-3xl animate-float-slow" />
        <div className="absolute top-[40%] -left-32 w-[360px] h-[360px] rounded-full bg-amber-300/10 dark:bg-amber-400/10 blur-3xl animate-float" />
        <div className="absolute bottom-[-10%] right-[10%] w-[300px] h-[300px] rounded-full bg-[#FF6F61]/10 dark:bg-[#FF6F61]/10 blur-3xl animate-drift" />
      </div>

      {/* ── Top bar ── */}
      <header className="relative z-20 sticky top-0 px-3 sm:px-5 pt-3 sm:pt-4 flex flex-col md:flex-row md:items-start justify-between gap-2 md:gap-5">
        <div className="flex items-center gap-3 min-w-0 bg-white dark:bg-[#15152b] rounded-xl shadow-[0_2px_12px_rgba(20,20,40,0.08)] dark:shadow-[0_2px_12px_rgba(0,0,0,0.4)] px-3 sm:px-4 py-2.5">
          <button
            onClick={goBackToEditor}
            title={backEngine ? 'Back to Editor' : 'Back to Dashboard'}
            className="p-1 rounded-md text-slate-600 dark:text-white/70 hover:bg-slate-100 dark:hover:bg-white/10"
          >
            <ArrowLeft size={18} />
          </button>
          <div className="hidden sm:flex items-center gap-1.5 pr-2 border-r border-slate-200 dark:border-white/10">
            <CartoonRocket className="w-6 h-6" />
            <span className="font-heading font-black text-base tracking-tight text-slate-800 dark:text-white">
              Tinkergyan
            </span>
          </div>
          <h1 className="font-heading font-bold text-lg sm:text-xl text-[#FF6F61] flex items-center gap-2 whitespace-nowrap shrink-0">
            <Brain size={18} /> Train AI
            {hasUnsavedChanges && (
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" title="Not saved yet" />
            )}
          </h1>
          <span className="text-slate-300 dark:text-white/20">|</span>
          <input
            value={projectTitle}
            onChange={(e) => {
              setProjectTitle(e.target.value);
              setHasUnsavedChanges(true);
            }}
            placeholder="Project name"
            className="font-heading font-semibold text-sm bg-transparent outline-none min-w-0 flex-1 md:flex-none md:max-w-[150px] truncate rounded px-1 -ml-1 border border-transparent hover:border-slate-300 dark:hover:border-white/20 focus:border-[#FF6F61] transition-colors"
          />
        </div>

        <div className="flex items-center gap-2 max-w-full overflow-x-auto md:overflow-visible [&>*]:shrink-0 [&>*]:whitespace-nowrap bg-white dark:bg-[#15152b] rounded-xl shadow-[0_2px_12px_rgba(20,20,40,0.08)] dark:shadow-[0_2px_12px_rgba(0,0,0,0.4)] px-2 py-2">
          {isAwaitingKind ? (
            <span className="px-3 py-1.5 text-sm font-medium text-slate-400 dark:text-white/30">
              Loading…
            </span>
          ) : (
            ALL_TABS.map(({ id, label }) => (
              <button
                key={id}
                onClick={() => {
                  setActiveTab(id);
                  useAIStore.getState().setSavedProjectAI({ tab: id });
                }}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${
                  activeTab === id
                    ? 'bg-[#FF6F61] text-white shadow-[0_2px_8px_-1px_rgba(255,111,97,0.5)]'
                    : 'text-slate-500 dark:text-white/50 hover:text-slate-800 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-white/5'
                }`}
              >
                {label}
              </button>
            ))
          )}
          <div className="w-px h-6 bg-slate-200 dark:bg-white/10 mx-1" />
          <button
            onClick={() => void handleSaveAI()}
            disabled={isSavingAI || isProjectSettling}
            title={isProjectSettling ? 'Still opening this project…' : 'Save to this project'}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium ${
              justSaved
                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                : primaryBtn
            }`}
          >
            {isSavingAI ? (
              <Loader2 size={14} className="animate-spin" />
            ) : justSaved ? (
              <Check size={14} />
            ) : (
              <Save size={14} />
            )}
            {isSavingAI ? 'Saving…' : justSaved ? 'Saved' : 'Save'}
          </button>
          {activeTab === 'image' && !isProjectSettling && (
            <>
              <button
                onClick={() => importZipRef.current?.click()}
                disabled={isImporting}
                title="Open a saved project file"
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium ${grayBtn}`}
              >
                {isImporting ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <FolderOpen size={14} />
                )}
                Open
              </button>
              <button
                onClick={() => void handleExportZip()}
                disabled={isExporting || totalSamples === 0}
                title="Download your project as a file"
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium ${grayBtn}`}
              >
                {isExporting ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Download size={14} />
                )}
                Download
              </button>
              <input
                ref={importZipRef}
                type="file"
                accept=".zip"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.[0]) {
                    void handleImportZip(e.target.files[0]);
                    e.target.value = '';
                  }
                }}
              />
            </>
          )}
        </div>
      </header>

      {/* ── Main content ── */}
      <main className="relative z-10 flex-1 flex flex-col">
        {isAwaitingKind ? (
          <div className="flex flex-col items-center justify-center gap-3 py-24">
            <Loader2 size={36} className="text-[#FF6F61] animate-spin" />
            <p className="text-sm font-semibold">Opening your project…</p>
          </div>
        ) : activeTab === 'text' ? (
          <div className="flex-1 flex justify-center py-4 px-3 sm:py-10 sm:px-6 min-h-[calc(100vh-96px)]">
            <div className="w-full max-w-2xl">
              <TextTrainerModal />
            </div>
          </div>
        ) : activeTab === 'audio' ? (
          <AudioTrainerTab />
        ) : activeTab === 'pose' ? (
          <PoseTrainerTab key="pose" />
        ) : activeTab === 'hand' ? (
          <HandTrainerTab key="hand" />
        ) : activeTab === 'numbers' ? (
          <TabularTrainerTab />
        ) : (
          <>
            {isLoading && (
              <div className="flex flex-col items-center justify-center gap-3 py-24">
                <Loader2 size={36} className="text-[#FF6F61] animate-spin" />
                <p className="text-sm font-semibold">{loadingMessage}</p>
                <p className={`text-xs ${muted}`}>This only happens once.</p>
              </div>
            )}

            {error && (
              <div className="mx-auto mt-4 w-full max-w-[1220px] px-4">
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-red-600 dark:text-red-400 text-sm">
                  {error}
                </div>
              </div>
            )}

            {!isLoading && (
              <div className="flex-1 flex flex-col items-center py-4 px-3 sm:py-10 sm:px-6 min-h-[calc(100vh-96px)]">
                {isModelWarming && (
                  <div className="w-full max-w-[1400px] mb-5 flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-[#FFEDEA] dark:bg-[#FF6F61]/10 border border-[#FF6F61]/30 text-[#FF6F61] text-sm font-medium">
                    <Loader2 size={15} className="animate-spin shrink-0" />
                    Getting the image model ready (first time only) — name your classes and turn on
                    the camera meanwhile.
                  </div>
                )}
                <div
                  className={`w-full max-w-[1400px] flex-1 grid ${gridCols} gap-5 md:gap-9 items-stretch`}
                >
                  {/* ── Classes ── */}
                  <section className="min-w-0 flex flex-col gap-5">
                    {classes.map((className, classIdx) => {
                      const count = exampleCounts[className] ?? 0;
                      const thumbs = sampleThumbnails[className] ?? [];
                      const isOpen = webcamClass === className;
                      const classColor = CLASS_COLORS[classIdx % CLASS_COLORS.length];
                      return (
                        <div
                          key={className}
                          className={`${card} overflow-hidden border-l-[5px]`}
                          style={{ borderLeftColor: classColor }}
                        >
                          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-white/10">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: classColor }}
                              />
                              {editingClass === className ? (
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    handleRenameClass(className, editingValue);
                                    setEditingClass(null);
                                  }}
                                  className="flex items-center gap-1.5 min-w-0"
                                >
                                  <input
                                    autoFocus
                                    type="text"
                                    value={editingValue}
                                    onChange={(e) => setEditingValue(e.target.value)}
                                    onBlur={(e) => {
                                      const next = e.relatedTarget as HTMLElement | null;
                                      if (next && e.currentTarget.form?.contains(next)) return;
                                      handleRenameClass(className, editingValue);
                                      setEditingClass(null);
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        handleRenameClass(className, editingValue);
                                        setEditingClass(null);
                                      } else if (e.key === 'Escape') {
                                        e.preventDefault();
                                        setEditingClass(null);
                                      }
                                    }}
                                    className="font-heading font-semibold text-lg md:text-xl bg-white dark:bg-[#1b1b33] px-2 py-0.5 rounded border border-[#FF6F61] outline-none text-slate-800 dark:text-white min-w-0"
                                  />
                                  <button
                                    type="submit"
                                    className="p-1 rounded text-emerald-500 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 shrink-0"
                                    title="Save name"
                                  >
                                    <Check size={16} />
                                  </button>
                                </form>
                              ) : (
                                <div
                                  className="flex items-center gap-2 min-w-0 cursor-pointer group/title"
                                  onClick={() => {
                                    setEditingClass(className);
                                    setEditingValue(className);
                                  }}
                                  title="Click to rename"
                                >
                                  <span className="font-heading font-semibold text-xl text-slate-800 dark:text-white truncate">
                                    {className}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setEditingClass(className);
                                      setEditingValue(className);
                                    }}
                                    title="Rename class"
                                    className="p-1 rounded text-slate-400 group-hover/title:text-slate-700 dark:group-hover/title:text-white hover:text-slate-600 transition-colors shrink-0"
                                  >
                                    <Pencil size={14} />
                                  </button>
                                </div>
                              )}
                            </div>
                            <div className="relative">
                              <button
                                onClick={() =>
                                  setMenuClass(menuClass === className ? null : className)
                                }
                                title="Class options"
                                className="p-1 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"
                              >
                                <MoreVertical size={16} />
                              </button>
                              {menuClass === className && (
                                <>
                                  <div
                                    className="fixed inset-0 z-10"
                                    onClick={() => setMenuClass(null)}
                                  />
                                  <div className="absolute right-0 top-full mt-1 z-20 w-56 rounded-lg bg-white dark:bg-[#24244a] shadow-lg border border-slate-200 dark:border-white/10 py-1 text-left">
                                    <button
                                      onClick={() => {
                                        setMenuClass(null);
                                        setEditingClass(className);
                                        setEditingValue(className);
                                      }}
                                      className="w-full px-3 py-2 text-sm text-left hover:bg-slate-50 dark:hover:bg-white/5 flex items-center gap-2 text-slate-700 dark:text-white/80"
                                    >
                                      <Pencil size={13} className="text-slate-400" />
                                      Rename class
                                    </button>
                                    <button
                                      onClick={() => {
                                        setMenuClass(null);
                                        setConfirmDelete({ kind: 'pictures', name: className });
                                      }}
                                      disabled={count === 0}
                                      className="w-full px-3 py-2 text-sm text-left hover:bg-slate-50 dark:hover:bg-white/5 disabled:opacity-40 disabled:cursor-not-allowed"
                                    >
                                      Delete all pictures in this class
                                      <span className={`block text-xs ${muted}`}>
                                        {count} pictures
                                      </span>
                                    </button>
                                    <button
                                      onClick={() => {
                                        setMenuClass(null);
                                        setConfirmDelete({ kind: 'class', name: className });
                                      }}
                                      disabled={classes.length <= 2}
                                      className="w-full px-3 py-2 text-sm text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 disabled:opacity-40 disabled:cursor-not-allowed"
                                    >
                                      Delete this class
                                      <span className={`block text-xs ${muted}`}>
                                        {classes.length <= 2
                                          ? 'You need at least 2 classes'
                                          : 'Removes the class and its pictures'}
                                      </span>
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          </div>

                          {isOpen ? (
                            <div className="flex bg-[#FFEDEA]/60 dark:bg-[#FF6F61]/10">
                              {/* Webcam recorder */}
                              <div className="w-[285px] shrink-0 p-4 flex flex-col gap-3">
                                <div className="flex items-center justify-between">
                                  <span className="text-sm font-medium text-[#FF6F61] dark:text-[#FFAB9E]">
                                    Webcam
                                  </span>
                                  <button
                                    onClick={() => {
                                      setWebcamClass(null);
                                      handleStopWebcam();
                                    }}
                                    title="Close webcam"
                                    className="p-1 rounded text-[#FF6F61] hover:bg-white/60"
                                  >
                                    <X size={16} />
                                  </button>
                                </div>
                                <div
                                  className={`relative aspect-square rounded-md bg-slate-900 overflow-hidden ${isCapturing === className ? 'ring-2 ring-red-500' : ''}`}
                                >
                                  <video
                                    ref={previewVideoRef}
                                    autoPlay
                                    playsInline
                                    muted
                                    className="w-full h-full object-cover"
                                    style={{ transform: 'scaleX(-1)' }}
                                  />
                                  {!isWebcamActive && (
                                    <div className="absolute inset-0 flex items-center justify-center text-white/50 text-xs">
                                      Starting camera…
                                    </div>
                                  )}
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    onMouseDown={() => handleCaptureStart(className)}
                                    onMouseUp={handleCaptureStop}
                                    onMouseLeave={handleCaptureStop}
                                    onTouchStart={() => handleCaptureStart(className)}
                                    onTouchEnd={handleCaptureStop}
                                    disabled={!isWebcamActive || !isModelLoaded}
                                    className={`flex-1 py-2.5 rounded-md text-sm font-semibold select-none transition-colors ${
                                      isCapturing === className
                                        ? 'bg-red-500 text-white'
                                        : 'bg-[#FF6F61] text-white hover:bg-[#E8584A] disabled:bg-slate-300'
                                    }`}
                                  >
                                    {isCapturing === className
                                      ? 'Recording…'
                                      : !isModelLoaded
                                        ? 'Getting ready…'
                                        : 'Hold to Record'}
                                  </button>
                                </div>
                              </div>
                              {/* Sample grid */}
                              <div className="flex-1 min-w-0 p-4 bg-white dark:bg-transparent">
                                <p className="text-sm font-medium mb-3">{count} Image Samples</p>
                                <div className="grid grid-cols-4 gap-2 max-h-[300px] overflow-y-auto pr-1">
                                  {thumbs.map((thumb, i) => (
                                    <div key={i} className="relative group">
                                      <img
                                        src={thumb}
                                        alt=""
                                        className="w-full aspect-square rounded-md object-cover"
                                        style={{ transform: 'scaleX(-1)' }}
                                      />
                                      <button
                                        onClick={() => handleDeleteSample(className, i)}
                                        title="Delete this sample"
                                        className="absolute inset-0 m-auto w-7 h-7 rounded bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                                      >
                                        <Trash2 size={13} />
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div className="px-5 py-5 space-y-3">
                              <p className={`text-sm font-medium ${muted}`}>
                                {count === 0 ? 'Add Image Samples:' : `${count} Image Samples`}
                              </p>
                              <div className="flex items-center gap-3 min-w-0">
                                <button
                                  onClick={async () => {
                                    if (!isWebcamActive) await handleStartWebcam();
                                    setWebcamClass(className);
                                  }}
                                  className={tile}
                                >
                                  <Video size={22} />
                                  <span className="text-[11px] font-medium">Webcam</span>
                                </button>
                                <button
                                  onClick={() => fileInputRefs.current[className]?.click()}
                                  onDragOver={(e) => e.preventDefault()}
                                  onDrop={(e) => {
                                    e.preventDefault();
                                    if (!isModelLoaded) return;
                                    const files = e.dataTransfer.files;
                                    if (files.length) void handleImageUpload(className, files);
                                  }}
                                  disabled={!isModelLoaded}
                                  className={tile}
                                >
                                  <Upload size={22} />
                                  <span className="text-[11px] font-medium">
                                    {uploadProgress[className] ?? 'Upload'}
                                  </span>
                                </button>
                                <input
                                  ref={(el) => {
                                    fileInputRefs.current[className] = el;
                                  }}
                                  type="file"
                                  accept="image/*"
                                  multiple
                                  className="hidden"
                                  onChange={(e) => {
                                    if (e.target.files?.length)
                                      void handleImageUpload(className, e.target.files);
                                    e.target.value = '';
                                  }}
                                />
                                {thumbs.length > 0 && (
                                  <div className="flex gap-1.5 overflow-x-auto min-w-0 pb-1">
                                    {thumbs.map((thumb, i) => (
                                      <img
                                        key={i}
                                        src={thumb}
                                        alt=""
                                        className="w-[62px] h-[62px] rounded-md object-cover shrink-0"
                                        style={{ transform: 'scaleX(-1)' }}
                                      />
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}

                    <button
                      onClick={handleAddClass}
                      className="w-full py-5 rounded-xl border-2 border-dashed border-slate-300 dark:border-white/15 text-slate-500 dark:text-white/50 text-base flex items-center justify-center gap-2 hover:border-[#FF6F61] hover:text-[#FF6F61] hover:bg-[#FFEDEA]/50 dark:hover:bg-[#FF6F61]/10 hover:scale-[1.01] active:scale-[0.99] transition-all"
                    >
                      <Plus size={18} /> Add a class
                    </button>
                    <div className="flex justify-end pt-1">
                      <button
                        onClick={handleResetAll}
                        className={`text-xs font-medium px-3 py-1.5 rounded-md hover:text-red-500 hover:bg-red-500/10 transition-colors ${muted}`}
                      >
                        Start over
                      </button>
                    </div>

                    {!showTraining && (
                      <div className="flex flex-col items-center gap-2 py-6 text-center">
                        <RobotMascot className="w-24 opacity-90" />
                        <p className={`text-sm max-w-xs ${muted}`}>
                          Add a few pictures to each class. Once you have some, I&apos;ll help you
                          train it! 🎉
                        </p>
                      </div>
                    )}

                    {/* Processing video — feeds the model; never shown. */}
                    <video
                      ref={videoRef}
                      autoPlay
                      playsInline
                      muted
                      className="fixed top-0 left-0 w-px h-px opacity-0 pointer-events-none"
                      aria-hidden
                    />
                  </section>

                  {/* ── Training ── */}
                  {showTraining && (
                    <section className="flex flex-col pt-1 h-full animate-pop-in">
                      <div className={`${card} p-6 flex flex-col gap-4 h-full`}>
                        <h2 className="font-heading text-lg font-semibold">Training</h2>
                        <button
                          onClick={() => void handleTrainModel()}
                          disabled={!canTrain || isTrainingModel || isTrained}
                          className={`w-full py-2 rounded-md text-sm font-semibold transition-colors flex items-center justify-center gap-2 ${
                            isTrained
                              ? grayBtn
                              : canTrain
                                ? primaryBtn
                                : 'bg-slate-100 text-slate-400 dark:bg-white/5 dark:text-white/30'
                          }`}
                        >
                          {isTrainingModel ? (
                            <>
                              <Loader2 size={14} className="animate-spin" /> Training…
                            </>
                          ) : isTrained ? (
                            'Model Trained'
                          ) : (
                            'Train Model'
                          )}
                        </button>
                        {isTrainingModel && (
                          <p className="text-xs text-[#FF6F61]">Preparing training data…</p>
                        )}
                        {!canTrain && !isTrained && (
                          <p className={`text-xs ${muted}`}>
                            Add image samples to at least 2 classes.
                          </p>
                        )}
                        {canTrain && minClassSamples < 8 && (
                          <p className="text-xs text-amber-600 dark:text-amber-400">
                            Tip: record about 8+ photos per class, from different angles and
                            lighting, for better accuracy.
                          </p>
                        )}
                        {isImbalanced && (
                          <p className="text-xs text-amber-600 dark:text-amber-400">
                            One class has many more photos than another. Add more to the smaller
                            class so the AI does not always pick the bigger one.
                          </p>
                        )}

                        <div className="border-t border-slate-100 dark:border-white/10 pt-3">
                          <button
                            onClick={() => setShowAdvanced((v) => !v)}
                            className="w-full flex items-center justify-between text-sm font-medium text-slate-700 dark:text-white/80"
                          >
                            <span>Advanced</span>
                            <ChevronDown
                              size={15}
                              className={`transition-transform ${showAdvanced ? 'rotate-180' : ''}`}
                            />
                          </button>
                          {showAdvanced && (
                            <div className="pt-3 space-y-3">
                              <div>
                                <p className="text-sm font-semibold text-slate-800 dark:text-white">
                                  How sure should it be before it guesses?
                                </p>
                                <p className={`text-xs mt-0.5 ${muted}`}>
                                  Pick one. You can change it any time.
                                </p>
                              </div>
                              <div className="space-y-2">
                                {CAREFUL_LEVELS.map((lvl) => (
                                  <button
                                    key={lvl.label}
                                    onClick={() =>
                                      setTrainingConfig((c) => ({
                                        ...c,
                                        predictionThreshold: lvl.value,
                                      }))
                                    }
                                    className={`w-full text-left p-3 rounded-lg border flex items-start gap-3 transition-colors ${
                                      careLevel === lvl.label
                                        ? 'border-[#FF6F61] bg-[#FF6F61]/10'
                                        : 'border-slate-200 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/5'
                                    }`}
                                  >
                                    <span className="text-xl leading-none mt-0.5">{lvl.emoji}</span>
                                    <span className="min-w-0">
                                      <span className="block text-sm font-semibold text-slate-800 dark:text-white">
                                        {lvl.label}
                                      </span>
                                      <span className={`block text-xs mt-0.5 ${muted}`}>
                                        {lvl.help}
                                      </span>
                                    </span>
                                  </button>
                                ))}
                              </div>
                              <button
                                onClick={() => setTrainingConfig({ ...DEFAULT_TRAINING_CONFIG })}
                                className={`flex items-center gap-1.5 text-xs font-medium hover:text-slate-800 dark:hover:text-white ${muted}`}
                              >
                                <RotateCcw size={12} /> Go back to Just right
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="border-t border-slate-100 dark:border-white/10 pt-3">
                          <button
                            onClick={() => setShowUnderTheHood((v) => !v)}
                            className="w-full flex items-center justify-between text-sm font-medium text-slate-700 dark:text-white/80"
                          >
                            <span className="flex items-center gap-1.5">
                              <BarChart3 size={14} /> Under the hood
                            </span>
                            <ChevronDown
                              size={15}
                              className={`transition-transform ${showUnderTheHood ? 'rotate-180' : ''}`}
                            />
                          </button>
                          {showUnderTheHood && (
                            <p className={`text-xs leading-relaxed mt-2 ${muted}`}>
                              Your computer looks at each picture and remembers what it looks like.
                              When you show it something new, it finds the pictures it remembers
                              most similar and picks that class. Nothing is sent anywhere: your
                              pictures stay on this computer.
                            </p>
                          )}
                        </div>
                      </div>
                    </section>
                  )}

                  {/* ── Preview ── */}
                  {showPreview && (
                    <section className="flex flex-col pt-1 h-full animate-pop-in">
                      <div className={`${card} overflow-hidden h-full flex flex-col`}>
                        <div className="flex items-center justify-between px-5 py-4">
                          <h2 className="font-heading text-lg font-semibold">Preview</h2>
                          <button
                            onClick={() => void handleExportModel()}
                            disabled={isExporting || totalSamples === 0}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold ${grayBtn}`}
                          >
                            {isExporting ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <Upload size={13} />
                            )}
                            Export Model
                          </button>
                        </div>

                        <div className="px-5 pb-4 space-y-3 border-t border-slate-100 dark:border-white/10 pt-3">
                          <div className="flex items-center justify-between">
                            <button
                              onClick={() => setShowPreviewInput(!showPreviewInput)}
                              className="text-sm font-medium text-slate-700 dark:text-white/80"
                            >
                              Input
                            </button>
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() =>
                                  isWebcamActive ? handleStopWebcam() : void handleStartWebcam()
                                }
                                title={isWebcamActive ? 'Turn camera off' : 'Turn camera on'}
                                className={`relative w-9 h-5 rounded-full transition-colors ${isWebcamActive ? 'bg-[#FF6F61]' : 'bg-slate-300 dark:bg-white/20'}`}
                              >
                                <span
                                  className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${isWebcamActive ? 'left-[18px]' : 'left-0.5'}`}
                                />
                              </button>
                              <span className={`text-xs font-medium ${muted}`}>
                                {isWebcamActive ? 'ON' : 'OFF'}
                              </span>
                              <select
                                value={inputMode}
                                onChange={(e) => setInputMode(e.target.value as 'webcam' | 'file')}
                                className="text-xs rounded-md border border-slate-200 dark:border-white/10 bg-transparent px-2 py-1 outline-none"
                              >
                                <option value="webcam">Webcam</option>
                                <option value="file">File</option>
                              </select>
                            </div>
                          </div>

                          {showPreviewInput && inputMode === 'webcam' && (
                            <div
                              className={`relative aspect-square rounded-md bg-slate-900 overflow-hidden ${isCapturing ? 'ring-2 ring-red-500' : ''}`}
                            >
                              <video
                                ref={outputVideoRef}
                                autoPlay
                                playsInline
                                muted
                                className="w-full h-full object-cover"
                                style={{ transform: 'scaleX(-1)' }}
                              />
                            </div>
                          )}

                          {showPreviewInput && inputMode === 'file' && (
                            <div
                              className="aspect-square rounded-md border-2 border-dashed border-slate-300 dark:border-white/15 flex flex-col items-center justify-center gap-2 cursor-pointer hover:border-[#FF6F61]"
                              onClick={() => testFileRef.current?.click()}
                              onDragOver={(e) => e.preventDefault()}
                              onDrop={(e) => {
                                e.preventDefault();
                                const file = e.dataTransfer.files[0];
                                if (file) void handleTestWithFile(file);
                              }}
                            >
                              {isTestingFile ? (
                                <Loader2 size={24} className="animate-spin text-[#FF6F61]" />
                              ) : (
                                <ImagePlus size={24} className="text-slate-400" />
                              )}
                              <span className={`text-xs font-medium ${muted}`}>
                                {isTestingFile ? 'Checking…' : 'Drop a picture or click'}
                              </span>
                              <input
                                ref={testFileRef}
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) => {
                                  if (e.target.files?.[0])
                                    void handleTestWithFile(e.target.files[0]);
                                  e.target.value = '';
                                }}
                              />
                            </div>
                          )}

                          {inputMode === 'webcam' &&
                            isWebcamActive &&
                            availableCameras.length > 1 && (
                              <select
                                value={selectedCameraId}
                                disabled={isSwitchingCamera}
                                onChange={(e) => void handleSwitchCamera(e.target.value)}
                                className="w-full text-xs rounded-md border border-slate-200 dark:border-white/10 bg-transparent px-2 py-1.5 outline-none"
                              >
                                {availableCameras.map((cam, i) => (
                                  <option
                                    key={cam.deviceId}
                                    value={cam.deviceId}
                                    className="bg-white dark:bg-[#1b1b33]"
                                  >
                                    {cam.label || `Camera ${i + 1}`}
                                  </option>
                                ))}
                              </select>
                            )}

                          {isTrained && inputMode === 'webcam' && isWebcamActive && (
                            <button
                              onClick={handleToggleTest}
                              className={`w-full py-2 rounded-md text-sm font-semibold ${isTesting ? 'bg-red-500 text-white' : primaryBtn}`}
                            >
                              {isTesting ? 'Stop guessing' : 'Start guessing'}
                            </button>
                          )}
                        </div>

                        <div className="px-5 py-4 border-t border-slate-100 dark:border-white/10 space-y-3">
                          <button
                            onClick={() => setShowPreviewOutput(!showPreviewOutput)}
                            className="text-sm font-medium text-slate-700 dark:text-white/80"
                          >
                            Output
                          </button>
                          {showPreviewOutput &&
                            (Object.keys(confidences).length === 0 ? (
                              <p className={`text-xs ${muted}`}>
                                {isTrained
                                  ? 'Show it a picture to see what it thinks.'
                                  : 'You must train a model on the left before you can preview it here.'}
                              </p>
                            ) : (
                              <div className="space-y-2">
                                {classes.map((label, idx) => {
                                  const conf = confidences[label] ?? 0;
                                  const color = CLASS_COLORS[idx % CLASS_COLORS.length];
                                  return (
                                    <div
                                      key={label}
                                      className={`relative h-9 rounded-md bg-slate-50 dark:bg-white/5 overflow-hidden flex items-center px-3 ${label === currentPrediction ? 'ring-2 ring-[#FF6F61]' : ''}`}
                                    >
                                      <div
                                        className="absolute inset-y-0 left-0 transition-all duration-200"
                                        style={{
                                          width: `${conf}%`,
                                          backgroundColor: color,
                                          opacity: 0.25,
                                        }}
                                      />
                                      <span
                                        className="relative text-sm font-semibold"
                                        style={{ color }}
                                      >
                                        {label}
                                      </span>
                                      <span
                                        className="relative ml-auto text-xs font-semibold"
                                        style={{ color }}
                                      >
                                        {conf}%
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            ))}
                        </div>
                      </div>
                    </section>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {/* Confirm delete */}
      {confirmDelete && (
        <div className="fixed inset-0 z-30 bg-black/50 flex items-center justify-center p-6">
          <div className="bg-white dark:bg-[#1b1b33] rounded-xl w-full max-w-sm shadow-2xl p-5 space-y-4">
            <div className="space-y-1.5">
              <h3 className="font-semibold text-base">
                {confirmDelete.kind === 'class'
                  ? `Delete "${confirmDelete.name}"?`
                  : `Delete all pictures in "${confirmDelete.name}"?`}
              </h3>
              <p className={`text-sm ${muted}`}>
                {confirmDelete.kind === 'class'
                  ? 'This removes the class and all of its pictures. This cannot be undone.'
                  : 'All pictures in this class will be removed. The class itself stays. This cannot be undone.'}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmDelete(null)}
                className="px-4 py-2 rounded-md text-sm font-medium text-slate-600 dark:text-white/70 hover:bg-slate-100 dark:hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  if (confirmDelete.kind === 'class') handleRemoveClass(confirmDelete.name);
                  else handleClearClass(confirmDelete.name);
                  setConfirmDelete(null);
                }}
                className="px-4 py-2 rounded-md text-sm font-semibold bg-red-600 text-white hover:bg-red-700"
              >
                {confirmDelete.kind === 'class' ? 'Delete class' : 'Delete pictures'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Per-class sample gallery */}
      {galleryClass && (
        <div className="fixed inset-0 z-30 bg-black/50 flex items-center justify-center p-6">
          <div className="bg-white dark:bg-[#1b1b33] rounded-xl w-full max-w-2xl max-h-[80vh] shadow-2xl overflow-hidden flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-white/10">
              <span className="font-semibold text-sm">
                {galleryClass} · {sampleThumbnails[galleryClass]?.length ?? 0} pictures
              </span>
              <button
                onClick={() => setGalleryClass(null)}
                className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-white/10"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 overflow-y-auto">
              {(sampleThumbnails[galleryClass]?.length ?? 0) === 0 ? (
                <p className={`text-sm text-center py-8 ${muted}`}>
                  No pictures left in this class.
                </p>
              ) : (
                <div className="grid grid-cols-6 gap-3">
                  {sampleThumbnails[galleryClass]!.map((thumb, i) => (
                    <div key={i} className="relative group">
                      <img
                        src={thumb}
                        alt=""
                        className="w-full aspect-square rounded-lg object-cover"
                        style={{ transform: 'scaleX(-1)' }}
                      />
                      <button
                        onClick={() => handleDeleteSample(galleryClass, i)}
                        title="Delete this picture"
                        className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-500 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <X size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Leave-without-saving */}
      {showLeaveConfirm && (
        <div className="fixed inset-0 z-30 bg-black/50 flex items-center justify-center p-6">
          <div className="bg-white dark:bg-[#1b1b33] rounded-xl w-full max-w-sm shadow-2xl overflow-hidden">
            <div className="p-5 space-y-2">
              <h3 className="font-semibold text-sm flex items-center gap-2">
                <AlertTriangle size={16} className="text-amber-500" /> Save your pictures first?
              </h3>
              <p className={`text-xs leading-relaxed ${muted}`}>
                You have not saved your latest changes. If you leave now they will be lost.
              </p>
            </div>
            <div className="flex flex-col gap-2 p-4 pt-0">
              <button
                onClick={() => void handleSaveAndLeave()}
                disabled={isSavingAI}
                className={`w-full py-2.5 rounded-md text-sm font-semibold disabled:opacity-60 ${primaryBtn}`}
              >
                Save and leave
              </button>
              <button
                onClick={handleDiscardAndLeave}
                disabled={isSavingAI}
                className="w-full py-2.5 rounded-md text-sm font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10"
              >
                Leave without saving
              </button>
              <button
                onClick={() => setShowLeaveConfirm(false)}
                disabled={isSavingAI}
                className={`w-full py-2 text-xs font-medium ${muted}`}
              >
                Stay here
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Export code snippet */}
      {showExportCode &&
        (() => {
          const snippet = `<!-- Load TF.js + MobileNet + KNN in any webpage -->
<script src="https://cdn.jsdelivr.net/npm/@tensorflow/tfjs"></script>
<script src="https://cdn.jsdelivr.net/npm/@tensorflow-models/mobilenet"></script>
<script src="https://cdn.jsdelivr.net/npm/@tensorflow-models/knn-classifier"></script>
<script>
async function loadMyModel() {
  const net = await mobilenet.load({ version: 2, alpha: 0.5 });
  const classifier = knnClassifier.create();
  const res = await fetch('tinkergyan-model-dataset.json');
  const { classes } = await res.json();
  for (const [label, c] of Object.entries(classes)) {
    const bytes = Uint8Array.from(atob(c.data), (ch) => ch.charCodeAt(0));
    classifier.setClassifierDataset({
      ...classifier.getClassifierDataset(),
      [label]: tf.tensor2d(new Float32Array(bytes.buffer), [c.n, c.d])
    });
  }
  return { net, classifier };
}
</script>`;
          return (
            <div className="fixed inset-0 z-30 bg-black/50 flex items-center justify-center p-6">
              <div className="bg-white dark:bg-[#1b1b33] rounded-xl w-full max-w-xl shadow-2xl overflow-hidden">
                <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-white/10">
                  <span className="font-semibold text-sm flex items-center gap-2">
                    <PackageOpen size={16} className="text-[#FF6F61]" /> Your model is downloaded
                  </span>
                  <button
                    onClick={() => setShowExportCode(false)}
                    className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-white/10"
                  >
                    <X size={16} />
                  </button>
                </div>
                <div className="p-5 space-y-3">
                  <p className={`text-xs leading-relaxed ${muted}`}>
                    Put the downloaded file next to this code in a folder and open it in a browser:
                  </p>
                  <div className="relative">
                    <pre className="bg-slate-50 dark:bg-black/40 border border-slate-200 dark:border-white/10 rounded-lg p-4 text-[11px] font-mono overflow-x-auto whitespace-pre-wrap">
                      {snippet}
                    </pre>
                    <button
                      onClick={() => {
                        void navigator.clipboard.writeText(snippet);
                        setSnippetCopied(true);
                        setTimeout(() => setSnippetCopied(false), 2000);
                      }}
                      className="absolute top-2 right-2 flex items-center gap-1 px-2 py-1 rounded-md bg-white dark:bg-white/10 shadow-sm text-[10px] font-semibold"
                    >
                      {snippetCopied ? (
                        <Check size={11} className="text-emerald-500" />
                      ) : (
                        <Copy size={11} />
                      )}
                      {snippetCopied ? 'Copied!' : 'Copy'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
    </div>
  );
}
