import {
  Clapperboard,
  Database,
  Download,
  Film,
  Image as ImageIcon,
  RefreshCw,
  Repeat,
  Sparkles,
  Video,
  Wand2,
  X,
} from 'lucide-react';
import {FormEvent, useEffect, useRef, useState} from 'react';
import {apiFetch, formatBytes} from '../api';

interface CreativeMediaStudioProps {
  onHistoryRefresh: () => void;
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

type CreativeMode = 'image' | 'video' | 'flick' | 'banana';
type VideoGenSubMode = 'text' | 'image' | 'storyboard' | 'edit_video' | 'extend';

interface DbRecordSample {
  external_id: string;
  title: string;
  thumb_url?: string;
}

const IMAGE_STYLE_PRESETS = [
  {label: 'Brak (czysta instrukcja)', value: ''},
  {label: 'Fotografia kinowa 35mm', value: 'Cinematic 35mm film photography, shallow depth of field, natural skin texture, volumetric lighting'},
  {label: 'Studio Editorial', value: 'High-fashion editorial studio photography, softbox key light, crisp shadows, clean backdrop'},
  {label: 'Neon Cyberpunk', value: 'Futuristic neon night atmosphere, magenta and cyan rim lighting, wet reflections'},
  {label: 'Anime / Ilustracja', value: 'High-detail modern anime illustration, crisp linework, vibrant cel shading'},
  {label: 'Render 3D Octane', value: 'Ultra-detailed 3D product render, studio rim light, physically based materials'},
];

const FLICK_MOTION_PRESETS = [
  {label: 'Płynny najazd kamery (Zoom In)', value: 'Smooth cinematic slow dolly push-in towards the subject with subtle ambient motion'},
  {label: 'Orbita wokół sceny', value: 'Smooth orbital camera movement around the central subject, steady lighting'},
  {label: 'Dynamiczny tracking', value: 'Energetic handheld tracking shot with crisp motion and vibrant highlights'},
  {label: 'Subtelny ruch światła i detali', value: 'Tripod-locked frame with gentle breeze, hair motion, and shifting ambient light'},
];

const BANANA_EDIT_PRESETS = [
  {label: 'Kinowe światło Golden Hour', prompt: 'Relight the scene with warm golden hour sunset sunlight, natural shadows, keeping subject identity intact.'},
  {label: 'Tło neonowe studio', prompt: 'Replace the background with a sleek dark studio illuminated by subtle cyan and amber neon light bars.'},
  {label: 'Wyostrzenie i detale 4K', prompt: 'Enhance clarity, textures, lighting contrast, and fine details without changing composition.'},
  {label: 'Styl ilustracji Anime', prompt: 'Transform the image into a crisp modern anime illustration while preserving exact pose and framing.'},
  {label: 'Czarno-biały kontrast 35mm', prompt: 'Convert into dramatic high-contrast monochrome 35mm film photography with fine film grain.'},
];

function dataUrlToFile(dataUrl: string, filename: string): File {
  const [header, b64] = dataUrl.split(',');
  const mimeMatch = header.match(/data:([^;]+);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], filename, {type: mime});
}

export function CreativeMediaStudio({onHistoryRefresh, onNotify}: CreativeMediaStudioProps) {
  const [mode, setMode] = useState<CreativeMode>('image');

  // Shared DB Thumbnail Picker modal
  const [thumbPickerTarget, setThumbPickerTarget] = useState<CreativeMode | null>(null);
  const [dbQuery, setDbQuery] = useState('');
  const [dbRows, setDbRows] = useState<DbRecordSample[]>([]);
  const [dbLoading, setDbLoading] = useState(false);

  // 1. Generate Image state
  const [imgPrompt, setImgPrompt] = useState('');
  const [imgNegative, setImgNegative] = useState('');
  const [imgStyle, setImgStyle] = useState('');
  const [imgModel, setImgModel] = useState<'gemini-nano-banana-2.1' | 'gemini-3.1-flash-lite-image'>(
    'gemini-nano-banana-2.1',
  );
  const [imgAspect, setImgAspect] = useState('16:9');
  const [imgSize, setImgSize] = useState('1K');
  const [imgUseSearch, setImgUseSearch] = useState(false);
  const [imgRefFiles, setImgRefFiles] = useState<File[]>([]);
  const [imgRefUrl, setImgRefUrl] = useState('');
  const [imgLoading, setImgLoading] = useState(false);
  const [imgResult, setImgResult] = useState<{imageDataUrl: string; commentary: string; model?: string} | null>(null);

  // 2. Generate Video state
  const [vidSubMode, setVidSubMode] = useState<VideoGenSubMode>('text');
  const [vidPrompt, setVidPrompt] = useState('');
  const [vidFiles, setVidFiles] = useState<File[]>([]);
  const [vidSourceVideoFile, setVidSourceVideoFile] = useState<File | null>(null);
  const [vidSourceUrl, setVidSourceUrl] = useState('');
  const [vidAspect, setVidAspect] = useState<'16:9' | '9:16'>('16:9');
  const [vidDuration, setVidDuration] = useState('6s');
  const [vidResolution, setVidResolution] = useState<'360p' | '720p' | '1080p'>('720p');
  const [vidInteractionId, setVidInteractionId] = useState<string | null>(null);
  const [vidStatus, setVidStatus] = useState('');
  const [vidDataUrl, setVidDataUrl] = useState<string | null>(null);
  const [vidUri, setVidUri] = useState<string | null>(null);
  const [vidGifResult, setVidGifResult] = useState<{gifDataUrl: string; filename: string; sizeBytes: number} | null>(null);
  const [convertingVidGif, setConvertingVidGif] = useState(false);
  const vidPollRef = useRef<number | null>(null);

  // 3. Generate Flick state
  const [flickPrompt, setFlickPrompt] = useState('');
  const [flickMotion, setFlickMotion] = useState(FLICK_MOTION_PRESETS[0].value);
  const [flickFile, setFlickFile] = useState<File | null>(null);
  const [flickSourceUrl, setFlickSourceUrl] = useState('');
  const [flickAspect, setFlickAspect] = useState<'9:16' | '16:9'>('9:16');
  const [flickDuration, setFlickDuration] = useState('4s');
  const [flickBoomerangGif, setFlickBoomerangGif] = useState(true);
  const [flickInteractionId, setFlickInteractionId] = useState<string | null>(null);
  const [flickStatus, setFlickStatus] = useState('');
  const [flickVideoUrl, setFlickVideoUrl] = useState<string | null>(null);
  const [flickGifUrl, setFlickGifUrl] = useState<string | null>(null);
  const [flickGifConverting, setFlickGifConverting] = useState(false);
  const flickPollRef = useRef<number | null>(null);

  // 4. Banana Studio state
  const [bananaModel, setBananaModel] = useState<'gemini-3.1-flash-lite-image' | 'gemini-nano-banana-2.1'>(
    'gemini-3.1-flash-lite-image',
  );
  const [bananaPrompt, setBananaPrompt] = useState('');
  const [bananaAspect, setBananaAspect] = useState('1:1');
  const [bananaSize, setBananaSize] = useState('1K');
  const [bananaSourceFile, setBananaSourceFile] = useState<File | null>(null);
  const [bananaSourcePreview, setBananaSourcePreview] = useState<string | null>(null);
  const [bananaSourceUrl, setBananaSourceUrl] = useState('');
  const [bananaLoading, setBananaLoading] = useState(false);
  const [bananaOutputUrl, setBananaOutputUrl] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (vidPollRef.current !== null) window.clearInterval(vidPollRef.current);
      if (flickPollRef.current !== null) window.clearInterval(flickPollRef.current);
    };
  }, []);

  async function openDbThumbPicker(target: CreativeMode) {
    setThumbPickerTarget(target);
    setDbLoading(true);
    try {
      const qs = new URLSearchParams({per_page: '12', sort: 'updated_at', dir: 'desc'});
      if (dbQuery.trim()) qs.set('q', dbQuery.trim());
      const res = await apiFetch<{rows: DbRecordSample[]}>(`/api/videos?${qs.toString()}`);
      setDbRows((res.rows || []).filter((r) => r.thumb_url));
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setDbLoading(false);
    }
  }

  function selectDbThumb(row: DbRecordSample) {
    const url = String(row.thumb_url || '');
    if (!url || !thumbPickerTarget) return;
    if (thumbPickerTarget === 'image') {
      setImgRefUrl(url);
    } else if (thumbPickerTarget === 'video') {
      setVidSourceUrl(url);
      if (vidSubMode === 'text') setVidSubMode('image');
    } else if (thumbPickerTarget === 'flick') {
      setFlickSourceUrl(url);
    } else if (thumbPickerTarget === 'banana') {
      setBananaSourceUrl(url);
      setBananaSourcePreview(url);
      setBananaSourceFile(null);
    }
    setThumbPickerTarget(null);
    onNotify(`Wybrano miniaturę z rekordu ${row.external_id}.`, 'info');
  }

  // --- 1. Image Handler ---
  async function handleGenerateImage(e: FormEvent) {
    e.preventDefault();
    if (!imgPrompt.trim()) {
      onNotify('Podaj opis obrazu lub polecenie edycji.', 'err');
      return;
    }
    setImgLoading(true);
    try {
      const fd = new FormData();
      fd.append('prompt', imgPrompt);
      fd.append('aspectRatio', imgAspect);
      fd.append('imageSize', imgSize);
      fd.append('model', imgModel);
      fd.append('useSearch', String(imgUseSearch));
      if (imgStyle) fd.append('stylePreset', imgStyle);
      if (imgNegative.trim()) fd.append('negativePrompt', imgNegative.trim());
      if (imgRefUrl.trim()) fd.append('sourceImageUrl', imgRefUrl.trim());
      for (const f of imgRefFiles.slice(0, 4)) {
        fd.append('images', f);
      }
      const res = await apiFetch<{imageDataUrl: string; commentary: string; model?: string}>('/api/ai/images', {
        method: 'POST',
        body: fd,
      });
      setImgResult(res);
      onNotify('Obraz został wygenerowany.', 'ok');
      onHistoryRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setImgLoading(false);
    }
  }

  // --- 2. Video Handler ---
  async function handleStartVideo(e: FormEvent) {
    e.preventDefault();
    if (vidSubMode === 'text' && !vidPrompt.trim()) {
      onNotify('Wpisz opis sceny dla generatora Text-to-Video.', 'err');
      return;
    }
    if ((vidSubMode === 'image' || vidSubMode === 'storyboard') && vidFiles.length === 0 && !vidSourceUrl.trim()) {
      onNotify('Załącz klatkę źródłową lub wskaż miniaturę z bazy.', 'err');
      return;
    }
    if (vidSubMode === 'edit_video' && !vidSourceVideoFile) {
      onNotify('Załącz plik MP4/WebM do edycji wideo.', 'err');
      return;
    }
    if (vidSubMode === 'extend' && !vidInteractionId) {
      onNotify('Najpierw wygeneruj wideo, aby móc je przedłużyć.', 'err');
      return;
    }

    if (vidPollRef.current !== null) window.clearInterval(vidPollRef.current);
    setVidDataUrl(null);
    setVidUri(null);
    setVidGifResult(null);
    setVidStatus('in_progress');

    try {
      const fd = new FormData();
      fd.append('prompt', vidPrompt);
      fd.append('aspectRatio', vidAspect);
      fd.append('duration', vidDuration);
      fd.append('resolution', vidResolution);

      if (vidSubMode === 'extend' && vidInteractionId) {
        fd.append('previousInteractionId', vidInteractionId);
      } else if (vidSubMode === 'edit_video' && vidSourceVideoFile) {
        fd.append('video', vidSourceVideoFile);
      } else if (vidSubMode === 'image' || vidSubMode === 'storyboard') {
        for (const f of vidFiles.slice(0, 6)) {
          fd.append('images', f);
        }
        if (vidSourceUrl.trim()) fd.append('sourceImageUrl', vidSourceUrl.trim());
      }

      const started = await apiFetch<{id: string; status: string}>('/api/ai/video/start', {
        method: 'POST',
        body: fd,
      });
      setVidInteractionId(started.id);
      setVidStatus(started.status);

      vidPollRef.current = window.setInterval(async () => {
        try {
          const st = await apiFetch<{
            id: string;
            status: string;
            videoDataUrl: string | null;
            videoUri: string | null;
          }>(`/api/ai/video/${encodeURIComponent(started.id)}`);
          setVidStatus(st.status);
          if (st.videoDataUrl) setVidDataUrl(st.videoDataUrl);
          if (st.videoUri) setVidUri(st.videoUri);
          if (st.status !== 'in_progress') {
            if (vidPollRef.current !== null) {
              window.clearInterval(vidPollRef.current);
              vidPollRef.current = null;
            }
            if (st.status === 'completed') {
              onNotify('Wideo AI zostało wygenerowane.', 'ok');
              onHistoryRefresh();
            } else if (st.status === 'failed') {
              onNotify('Generowanie wideo zakończyło się błędem.', 'err');
            }
          }
        } catch {
          // transient poll
        }
      }, 3000);
    } catch (err) {
      setVidStatus('');
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleConvertVideoToGif() {
    if (!vidInteractionId) return;
    setConvertingVidGif(true);
    try {
      const res = await apiFetch<{gifDataUrl: string; filename: string; sizeBytes: number}>('/api/ai/video/to-gif', {
        method: 'POST',
        body: JSON.stringify({
          interactionId: vidInteractionId,
          options: {fps: 15, width: 480, durationSec: 10, boomerang: false},
        }),
      });
      setVidGifResult(res);
      onNotify(`Skonwertowano wideo do GIF (${formatBytes(res.sizeBytes)}).`, 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setConvertingVidGif(false);
    }
  }

  // --- 3. Flick Handler ---
  async function handleStartFlick(e: FormEvent) {
    e.preventDefault();
    if (!flickPrompt.trim() && !flickFile && !flickSourceUrl.trim()) {
      onNotify('Opisz ujęcie Flick lub załącz obraz referencyjny.', 'err');
      return;
    }

    if (flickPollRef.current !== null) window.clearInterval(flickPollRef.current);
    setFlickVideoUrl(null);
    setFlickGifUrl(null);
    setFlickStatus('in_progress');

    try {
      const combinedPrompt = [flickPrompt.trim(), flickMotion].filter(Boolean).join('. ');
      const fd = new FormData();
      fd.append('prompt', combinedPrompt);
      fd.append('aspectRatio', flickAspect);
      fd.append('duration', flickDuration);
      fd.append('resolution', '720p');
      if (flickFile) fd.append('image', flickFile);
      if (flickSourceUrl.trim()) fd.append('sourceImageUrl', flickSourceUrl.trim());

      const started = await apiFetch<{id: string; status: string}>('/api/ai/video/start', {
        method: 'POST',
        body: fd,
      });
      setFlickInteractionId(started.id);
      setFlickStatus(started.status);

      flickPollRef.current = window.setInterval(async () => {
        try {
          const st = await apiFetch<{
            id: string;
            status: string;
            videoDataUrl: string | null;
            videoUri: string | null;
          }>(`/api/ai/video/${encodeURIComponent(started.id)}`);
          setFlickStatus(st.status);
          const mediaUrl = st.videoDataUrl || st.videoUri || null;
          if (mediaUrl) setFlickVideoUrl(mediaUrl);

          if (st.status !== 'in_progress') {
            if (flickPollRef.current !== null) {
              window.clearInterval(flickPollRef.current);
              flickPollRef.current = null;
            }
            if (st.status === 'completed') {
              onNotify('Klip Flick został wygenerowany.', 'ok');
              onHistoryRefresh();
            } else if (st.status === 'failed') {
              onNotify('Generowanie klipu Flick nie powiodło się.', 'err');
            }
          }
        } catch {
          // transient poll
        }
      }, 3000);
    } catch (err) {
      setFlickStatus('');
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleConvertFlickToGif() {
    if (!flickInteractionId) return;
    setFlickGifConverting(true);
    try {
      const res = await apiFetch<{gifDataUrl: string; sizeBytes: number}>('/api/ai/video/to-gif', {
        method: 'POST',
        body: JSON.stringify({
          interactionId: flickInteractionId,
          options: {fps: 15, width: 480, durationSec: 8, boomerang: flickBoomerangGif},
        }),
      });
      setFlickGifUrl(res.gifDataUrl);
      onNotify(`Klip Flick wyeksportowany jako GIF (${formatBytes(res.sizeBytes)}).`, 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setFlickGifConverting(false);
    }
  }

  // --- 4. Banana Studio Handler ---
  async function handleRunBanana(e: FormEvent) {
    e.preventDefault();
    if (!bananaPrompt.trim()) {
      onNotify('Podaj instrukcję transformacji lub opis obrazu dla Nano Banana.', 'err');
      return;
    }
    setBananaLoading(true);
    try {
      const fd = new FormData();
      fd.append('prompt', bananaPrompt);
      fd.append('model', bananaModel);
      fd.append('aspectRatio', bananaAspect);
      fd.append('imageSize', bananaSize);
      if (bananaSourceFile) fd.append('image', bananaSourceFile);
      else if (bananaSourceUrl.trim()) fd.append('sourceImageUrl', bananaSourceUrl.trim());

      const res = await apiFetch<{imageDataUrl: string; commentary: string}>('/api/ai/images', {
        method: 'POST',
        body: fd,
      });
      setBananaOutputUrl(res.imageDataUrl);
      onNotify('Banana Studio wygenerowało nową wersję obrazu.', 'ok');
      onHistoryRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setBananaLoading(false);
    }
  }

  function handleIterateBananaOutput() {
    if (!bananaOutputUrl) return;
    const file = dataUrlToFile(bananaOutputUrl, `banana_iter_${Date.now()}.png`);
    setBananaSourceFile(file);
    setBananaSourcePreview(bananaOutputUrl);
    setBananaSourceUrl('');
    onNotify('Przekazano wynikowy obraz jako nowe źródło do dalszej iteracji.', 'info');
  }

  function sendDataUrlToMode(dataUrl: string, target: 'video' | 'flick' | 'banana') {
    const file = dataUrlToFile(dataUrl, `studio_frame_${Date.now()}.png`);
    if (target === 'video') {
      setVidFiles([file]);
      setVidSourceUrl('');
      setVidSubMode('image');
      setMode('video');
    } else if (target === 'flick') {
      setFlickFile(file);
      setFlickSourceUrl('');
      setMode('flick');
    } else {
      setBananaSourceFile(file);
      setBananaSourcePreview(dataUrl);
      setBananaSourceUrl('');
      setMode('banana');
    }
    onNotify(`Przekazano kadr do zakładki ${target.toUpperCase()}.`, 'info');
  }

  return (
    <div className="space-y-6">
      {/* Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setMode('image')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              mode === 'image' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            Generator Obrazów
          </button>
          <button
            type="button"
            onClick={() => setMode('video')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              mode === 'video' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Video className="h-3.5 w-3.5" />
            Generator Wideo
          </button>
          <button
            type="button"
            onClick={() => setMode('flick')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              mode === 'flick' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Clapperboard className="h-3.5 w-3.5" />
            Flick (Krótkie klipy i pętle)
          </button>
          <button
            type="button"
            onClick={() => setMode('banana')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              mode === 'banana' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Wand2 className="h-3.5 w-3.5" />
            Banana (Szybki Remix i Edycja)
          </button>
        </div>

        <button
          type="button"
          onClick={() => void openDbThumbPicker(mode)}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Database className="h-3.5 w-3.5" />
          Pobierz miniaturę z bazy
        </button>
      </div>

      {/* MODE 1: GENERATE IMAGE */}
      {mode === 'image' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form onSubmit={handleGenerateImage} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
            <h2 className="text-sm font-semibold text-slate-900">Kreator Obrazów AI</h2>

            <div>
              <label className="block text-xs font-medium text-slate-700">Prompt główny</label>
              <textarea
                rows={4}
                value={imgPrompt}
                onChange={(e) => setImgPrompt(e.target.value)}
                placeholder="Opisz scenę, światło, kompozycję, kolorystykę i kadr..."
                className="mt-1 w-full rounded-md border border-slate-300 p-2.5 text-xs text-slate-900"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              <div>
                <label className="block font-medium text-slate-700">Styl wizualny</label>
                <select
                  value={imgStyle}
                  onChange={(e) => setImgStyle(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  {IMAGE_STYLE_PRESETS.map((p) => (
                    <option key={p.label} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700">Wykluczenia (Negative prompt)</label>
                <input
                  type="text"
                  value={imgNegative}
                  onChange={(e) => setImgNegative(e.target.value)}
                  placeholder="np. rozmycie, znaki wodne, tekst"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700">Silnik</label>
                <select
                  value={imgModel}
                  onChange={(e) =>
                    setImgModel(e.target.value as 'gemini-nano-banana-2.1' | 'gemini-3.1-flash-lite-image')
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-xs"
                >
                  <option value="gemini-nano-banana-2.1">Pro (2.1)</option>
                  <option value="gemini-3.1-flash-lite-image">Szybki (Lite)</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700">Proporcje</label>
                <select
                  value={imgAspect}
                  onChange={(e) => setImgAspect(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-mono"
                >
                  <option value="16:9">16:9</option>
                  <option value="9:16">9:16</option>
                  <option value="1:1">1:1</option>
                  <option value="4:3">4:3</option>
                  <option value="3:4">3:4</option>
                  <option value="4:1">4:1 (Baner)</option>
                  <option value="1:4">1:4</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700">Rozmiar</label>
                <select
                  value={imgSize}
                  onChange={(e) => setImgSize(e.target.value)}
                  disabled={imgModel !== 'gemini-nano-banana-2.1'}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-mono disabled:opacity-50"
                >
                  <option value="1K">1K</option>
                  <option value="2K">2K</option>
                  <option value="4K">4K</option>
                </select>
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <label className="block font-medium text-slate-700">Obrazy referencyjne (do 4 plików lub z bazy)</label>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => setImgRefFiles(Array.from(e.target.files || []).slice(0, 4))}
                className="block w-full text-xs text-slate-700 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs"
              />
              {imgRefUrl && (
                <div className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                  <span className="truncate font-mono text-[11px] text-slate-600">{imgRefUrl}</span>
                  <button type="button" onClick={() => setImgRefUrl('')} className="text-slate-500 hover:text-slate-800">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            {imgModel === 'gemini-nano-banana-2.1' && (
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={imgUseSearch}
                  onChange={(e) => setImgUseSearch(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300"
                />
                Wspomaganie wyszukiwarką Google (Web + Image Search)
              </label>
            )}

            <button
              type="submit"
              disabled={imgLoading}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {imgLoading ? 'Generowanie obrazu...' : 'Generuj obraz'}
            </button>
          </form>

          <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
            <h2 className="text-sm font-semibold text-slate-900">Wynik generowania</h2>
            {!imgResult ? (
              <p className="mt-8 text-center text-xs text-slate-500">
                Uzupełnij prompt po lewej stronie i wygeneruj grafikę lub zmiksuj obrazy referencyjne.
              </p>
            ) : (
              <div className="mt-4 space-y-4">
                <img
                  src={imgResult.imageDataUrl}
                  alt="Wygenerowana grafika"
                  className="max-h-[460px] w-full rounded-md border border-slate-200 bg-slate-950 object-contain"
                />
                {imgResult.commentary && <p className="text-xs text-slate-600">{imgResult.commentary}</p>}
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={imgResult.imageDataUrl}
                    download={`studio_image_${Date.now()}.png`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Pobierz PNG
                  </a>
                  <button
                    type="button"
                    onClick={() => sendDataUrlToMode(imgResult.imageDataUrl, 'video')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    <Video className="h-3.5 w-3.5" />
                    Ożyw w Wideo
                  </button>
                  <button
                    type="button"
                    onClick={() => sendDataUrlToMode(imgResult.imageDataUrl, 'flick')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    <Clapperboard className="h-3.5 w-3.5" />
                    Utwórz Flick
                  </button>
                  <button
                    type="button"
                    onClick={() => sendDataUrlToMode(imgResult.imageDataUrl, 'banana')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    <Wand2 className="h-3.5 w-3.5" />
                    Edytuj w Banana
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* MODE 2: GENERATE VIDEO */}
      {mode === 'video' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form onSubmit={handleStartVideo} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
            <h2 className="text-sm font-semibold text-slate-900">Generator Wideo AI (Text / Image / Storyboard / Extend)</h2>

            <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 text-[11px] font-medium">
              {(
                [
                  {key: 'text', label: 'Tekst → Wideo'},
                  {key: 'image', label: 'Obraz → Wideo'},
                  {key: 'storyboard', label: 'Storyboard (do 6 klatek)'},
                  {key: 'edit_video', label: 'Edytuj MP4'},
                  {key: 'extend', label: 'Przedłuż (+10s)'},
                ] as const
              ).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setVidSubMode(t.key)}
                  className={`rounded px-2.5 py-1.5 transition-colors cursor-pointer ${
                    vidSubMode === t.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {(vidSubMode === 'image' || vidSubMode === 'storyboard') && (
              <div className="space-y-2 text-xs">
                <label className="block font-medium text-slate-700">
                  {vidSubMode === 'storyboard' ? 'Klatki referencyjne (2–6 obrazów)' : 'Klatka startowa (obraz)'}
                </label>
                <input
                  type="file"
                  accept="image/*"
                  multiple={vidSubMode === 'storyboard'}
                  onChange={(e) => setVidFiles(Array.from(e.target.files || []).slice(0, 6))}
                  className="block w-full text-xs text-slate-700 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs"
                />
                {vidSourceUrl && (
                  <div className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                    <span className="truncate font-mono text-[11px] text-slate-600">{vidSourceUrl}</span>
                    <button type="button" onClick={() => setVidSourceUrl('')}>
                      <X className="h-3.5 w-3.5 text-slate-500" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {vidSubMode === 'edit_video' && (
              <div className="space-y-2 text-xs">
                <label className="block font-medium text-slate-700">Klip wideo MP4 do przekształcenia</label>
                <input
                  type="file"
                  accept="video/mp4,video/webm,.mp4,.webm"
                  onChange={(e) => setVidSourceVideoFile(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-slate-700 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs"
                />
              </div>
            )}

            {vidSubMode === 'extend' && (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 font-mono text-[11px] text-slate-700">
                {vidInteractionId
                  ? `Aktywne wideo bazowe: ${vidInteractionId.slice(0, 22)}...`
                  : 'Wygeneruj najpierw klip wideo w bieżącej sesji, aby użyć funkcji Przedłuż.'}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700">Opis ruchu / sceny / instrukcja edycji</label>
              <textarea
                rows={4}
                value={vidPrompt}
                onChange={(e) => setVidPrompt(e.target.value)}
                placeholder="Opisz akcję, ujęcie kamery, oświetlenie i płynność ruchu..."
                className="mt-1 w-full rounded-md border border-slate-300 p-2.5 text-xs text-slate-900"
              />
            </div>

            <div className="grid grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700">Proporcje</label>
                <select
                  value={vidAspect}
                  onChange={(e) => setVidAspect(e.target.value as '16:9' | '9:16')}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2 font-mono text-xs"
                >
                  <option value="16:9">16:9</option>
                  <option value="9:16">9:16</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700">Długość</label>
                <select
                  value={vidDuration}
                  onChange={(e) => setVidDuration(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2 font-mono text-xs"
                >
                  <option value="4s">4s</option>
                  <option value="6s">6s</option>
                  <option value="8s">8s</option>
                  <option value="10s">10s</option>
                  <option value="12s">12s</option>
                  <option value="15s">15s</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700">Jakość</label>
                <select
                  value={vidResolution}
                  onChange={(e) => setVidResolution(e.target.value as '360p' | '720p' | '1080p')}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2 font-mono text-xs"
                >
                  <option value="360p">360p</option>
                  <option value="720p">720p HD</option>
                  <option value="1080p">1080p Full HD</option>
                </select>
              </div>
            </div>

            <button
              type="submit"
              disabled={vidStatus === 'in_progress'}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${vidStatus === 'in_progress' ? 'animate-spin' : ''}`} />
              {vidStatus === 'in_progress' ? 'Renderowanie wideo...' : 'Generuj wideo AI'}
            </button>
            {vidInteractionId && (
              <p className="font-mono text-[11px] text-slate-500">
                Status: {vidStatus} · ID: {vidInteractionId.slice(0, 18)}...
              </p>
            )}
          </form>

          <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
            <h2 className="text-sm font-semibold text-slate-900">Odtwarzacz wideo i eksport do GIF</h2>
            {!vidDataUrl && !vidUri ? (
              <p className="mt-8 text-center text-xs text-slate-500">
                Wybierz tryb (Tekst → Wideo, Obraz → Wideo, Storyboard lub Edycja MP4) i uruchom renderowanie po lewej stronie.
              </p>
            ) : (
              <div className="mt-4 space-y-4">
                <video
                  src={vidDataUrl || vidUri || ''}
                  controls
                  loop
                  className="max-h-[420px] w-full rounded-md border border-slate-200 bg-black"
                />
                <div className="flex flex-wrap items-center gap-2">
                  {(vidDataUrl || vidUri) && (
                    <a
                      href={vidDataUrl || vidUri || '#'}
                      download={`studio_video_${Date.now()}.mp4`}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Pobierz MP4
                    </a>
                  )}
                  <button
                    type="button"
                    disabled={convertingVidGif}
                    onClick={() => void handleConvertVideoToGif()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                  >
                    <Film className="h-3.5 w-3.5" />
                    {convertingVidGif ? 'Konwertowanie...' : 'Konwertuj do GIF'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setVidSubMode('extend')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    Przedłuż scenę (+10s)
                  </button>
                </div>

                {vidGifResult && (
                  <div className="space-y-2 border-t border-slate-200 pt-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800">
                        Wygenerowany GIF ({formatBytes(vidGifResult.sizeBytes)})
                      </span>
                      <a
                        href={vidGifResult.gifDataUrl}
                        download={vidGifResult.filename}
                        className="font-medium text-slate-900 underline"
                      >
                        Pobierz .gif
                      </a>
                    </div>
                    <img
                      src={vidGifResult.gifDataUrl}
                      alt="GIF z wideo AI"
                      className="max-h-72 rounded-md border border-slate-200 bg-slate-950"
                    />
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* MODE 3: FLICK */}
      {mode === 'flick' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form onSubmit={handleStartFlick} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
            <h2 className="text-sm font-semibold text-slate-900">Flick Studio — Krótkie dynamiczne klipy i pętle</h2>
            <p className="text-xs text-slate-500">
              Twórz krótkie pionowe (9:16) lub poziome (16:9) ujęcia motion-clip i eksportuj je jako płynny MP4 lub zapętlony GIF.
            </p>

            <div>
              <label className="block text-xs font-medium text-slate-700">Klatka startowa (opcjonalna)</label>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => setFlickFile(e.target.files?.[0] || null)}
                className="mt-1 block w-full text-xs text-slate-700 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs"
              />
              {flickSourceUrl && (
                <div className="mt-2 flex items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
                  <span className="truncate font-mono text-[11px] text-slate-600">{flickSourceUrl}</span>
                  <button type="button" onClick={() => setFlickSourceUrl('')}>
                    <X className="h-3.5 w-3.5 text-slate-500" />
                  </button>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Opis klipu Flick</label>
              <textarea
                rows={3}
                value={flickPrompt}
                onChange={(e) => setFlickPrompt(e.target.value)}
                placeholder="Opisz akcję, dynamikę ujęcia, klimat sceny..."
                className="mt-1 w-full rounded-md border border-slate-300 p-2.5 text-xs"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
              <div className="sm:col-span-3">
                <label className="block font-medium text-slate-700">Styl ruchu kamery</label>
                <select
                  value={flickMotion}
                  onChange={(e) => setFlickMotion(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  {FLICK_MOTION_PRESETS.map((m) => (
                    <option key={m.label} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700">Format</label>
                <select
                  value={flickAspect}
                  onChange={(e) => setFlickAspect(e.target.value as '9:16' | '16:9')}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs"
                >
                  <option value="9:16">9:16 (Flick pion)</option>
                  <option value="16:9">16:9 (Poziom)</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700">Czas trwania</label>
                <select
                  value={flickDuration}
                  onChange={(e) => setFlickDuration(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs"
                >
                  <option value="3s">3s (ekspresowy)</option>
                  <option value="4s">4s</option>
                  <option value="5s">5s</option>
                  <option value="6s">6s</option>
                </select>
              </div>
              <div className="flex items-end pb-1">
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={flickBoomerangGif}
                    onChange={(e) => setFlickBoomerangGif(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300"
                  />
                  GIF Boomerang
                </label>
              </div>
            </div>

            <button
              type="submit"
              disabled={flickStatus === 'in_progress'}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Clapperboard className="h-3.5 w-3.5" />
              {flickStatus === 'in_progress' ? 'Renderowanie Flick...' : 'Generuj klip Flick'}
            </button>
          </form>

          <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
            <h2 className="text-sm font-semibold text-slate-900">Podgląd zapętlonego klipu Flick</h2>
            {!flickVideoUrl ? (
              <p className="mt-8 text-center text-xs text-slate-500">
                Uruchom generowanie klipu po lewej stronie. Gotowy Flick będzie odtwarzany w ciągłej pętli z opcją natychmiastowej konwersji na GIF.
              </p>
            ) : (
              <div className="mt-4 space-y-4">
                <video
                  src={flickVideoUrl}
                  autoPlay
                  loop
                  muted
                  playsInline
                  controls
                  className="mx-auto max-h-[460px] rounded-md border border-slate-200 bg-black"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={flickVideoUrl}
                    download={`flick_${Date.now()}.mp4`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Pobierz MP4
                  </a>
                  <button
                    type="button"
                    disabled={flickGifConverting}
                    onClick={() => void handleConvertFlickToGif()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                  >
                    <Repeat className="h-3.5 w-3.5" />
                    {flickGifConverting ? 'Konwertowanie GIF...' : 'Eksportuj jako zapętlony GIF'}
                  </button>
                </div>
                {flickGifUrl && (
                  <div className="space-y-2 border-t border-slate-200 pt-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800">Gotowy GIF z Flick</span>
                      <a href={flickGifUrl} download={`flick_${Date.now()}.gif`} className="font-medium underline">
                        Pobierz .gif
                      </a>
                    </div>
                    <img src={flickGifUrl} alt="Flick GIF" className="max-h-72 rounded-md border border-slate-200" />
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* MODE 4: BANANA STUDIO */}
      {mode === 'banana' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form onSubmit={handleRunBanana} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
            <h2 className="text-sm font-semibold text-slate-900">Nano Banana Studio — Szybka edycja i iteracyjny remix</h2>
            <p className="text-xs text-slate-500">
              Wgraj zdjęcie lub wybierz miniaturę rekordu z bazy, zastosuj szybki preset lub własną instrukcję edycji i porównuj efekt Przed / Po.
            </p>

            <div>
              <label className="block text-xs font-medium text-slate-700">Obraz bazowy do edycji</label>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const file = e.target.files?.[0] || null;
                  setBananaSourceFile(file);
                  setBananaSourceUrl('');
                  if (file) {
                    const reader = new FileReader();
                    reader.onload = () => setBananaSourcePreview(String(reader.result || ''));
                    reader.readAsDataURL(file);
                  } else {
                    setBananaSourcePreview(null);
                  }
                }}
                className="mt-1 block w-full text-xs text-slate-700 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs"
              />
            </div>

            <div>
              <p className="mb-1.5 text-xs font-medium text-slate-700">Szybkie presety edycji</p>
              <div className="flex flex-wrap gap-1.5">
                {BANANA_EDIT_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => setBananaPrompt(p.prompt)}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-slate-400 hover:bg-slate-100 cursor-pointer"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Instrukcja zmiany / remixu</label>
              <textarea
                rows={3}
                value={bananaPrompt}
                onChange={(e) => setBananaPrompt(e.target.value)}
                placeholder="Np. Zmień tło na nocne miasto w deszczu, zachowaj postać i popraw ostrość..."
                className="mt-1 w-full rounded-md border border-slate-300 p-2.5 text-xs"
              />
            </div>

            <div className="grid grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700">Model Banana</label>
                <select
                  value={bananaModel}
                  onChange={(e) =>
                    setBananaModel(e.target.value as 'gemini-3.1-flash-lite-image' | 'gemini-nano-banana-2.1')
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-xs"
                >
                  <option value="gemini-3.1-flash-lite-image">Flash Lite (ekspresowy)</option>
                  <option value="gemini-nano-banana-2.1">Banana 2.1 (HD/4K)</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700">Proporcje</label>
                <select
                  value={bananaAspect}
                  onChange={(e) => setBananaAspect(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2 font-mono text-xs"
                >
                  <option value="1:1">1:1</option>
                  <option value="16:9">16:9</option>
                  <option value="9:16">9:16</option>
                  <option value="4:3">4:3</option>
                  <option value="3:4">3:4</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700">Rozmiar</label>
                <select
                  value={bananaSize}
                  onChange={(e) => setBananaSize(e.target.value)}
                  disabled={bananaModel !== 'gemini-nano-banana-2.1'}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2 font-mono text-xs disabled:opacity-50"
                >
                  <option value="1K">1K</option>
                  <option value="2K">2K</option>
                  <option value="4K">4K</option>
                </select>
              </div>
            </div>

            <button
              type="submit"
              disabled={bananaLoading}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Wand2 className="h-3.5 w-3.5" />
              {bananaLoading ? 'Przetwarzanie Banana...' : 'Wykonaj Remix / Edycję'}
            </button>
          </form>

          <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
            <h2 className="text-sm font-semibold text-slate-900">Porównanie Przed / Po</h2>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Przed (źródło)</p>
                {bananaSourcePreview ? (
                  <img
                    src={bananaSourcePreview}
                    alt="Obraz źródłowy"
                    className="h-64 w-full rounded-md border border-slate-200 bg-slate-950 object-contain"
                  />
                ) : (
                  <div className="flex h-64 items-center justify-center rounded-md border border-dashed border-slate-200 bg-slate-50 px-4 text-center text-xs text-slate-400">
                    Opcjonalny obraz źródłowy lub miniatura z bazy
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Po (Banana AI)</p>
                {bananaOutputUrl ? (
                  <img
                    src={bananaOutputUrl}
                    alt="Wynik Banana Studio"
                    className="h-64 w-full rounded-md border border-slate-200 bg-slate-950 object-contain"
                  />
                ) : (
                  <div className="flex h-64 items-center justify-center rounded-md border border-dashed border-slate-200 bg-slate-50 px-4 text-center text-xs text-slate-400">
                    Tutaj pojawi się wygenerowana lub zremiksowana grafika
                  </div>
                )}
              </div>
            </div>

            {bananaOutputUrl && (
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4">
                <a
                  href={bananaOutputUrl}
                  download={`banana_${Date.now()}.png`}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  Pobierz PNG
                </a>
                <button
                  type="button"
                  onClick={handleIterateBananaOutput}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Iteruj wynik (kolejna zmiana)
                </button>
                <button
                  type="button"
                  onClick={() => sendDataUrlToMode(bananaOutputUrl, 'flick')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  <Clapperboard className="h-3.5 w-3.5" />
                  Ożyw jako Flick
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {/* DB Thumbnail Picker Modal */}
      {thumbPickerTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          onClick={() => setThumbPickerTarget(null)}
        >
          <div
            className="flex max-h-[82vh] w-full max-w-3xl flex-col rounded-lg border border-slate-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <h3 className="text-sm font-semibold text-slate-900">Wybierz miniaturę z bazy rekordów</h3>
              <button
                type="button"
                onClick={() => setThumbPickerTarget(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-3 text-xs">
              <input
                type="text"
                value={dbQuery}
                onChange={(e) => setDbQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void openDbThumbPicker(thumbPickerTarget);
                }}
                placeholder="Szukaj po tytule, kategorii, ID..."
                className="flex-1 rounded-md border border-slate-300 px-3 py-1.5"
              />
              <button
                type="button"
                onClick={() => void openDbThumbPicker(thumbPickerTarget)}
                className="rounded-md bg-slate-900 px-3.5 py-1.5 font-medium text-white hover:bg-slate-800 cursor-pointer"
              >
                Szukaj
              </button>
            </div>
            <div className="grid flex-1 grid-cols-2 gap-3 overflow-y-auto p-5 sm:grid-cols-3">
              {dbLoading ? (
                <div className="col-span-full py-10 text-center text-xs text-slate-500">Ładowanie rekordów...</div>
              ) : dbRows.length === 0 ? (
                <div className="col-span-full py-10 text-center text-xs text-slate-500">
                  Brak rekordów z miniaturą thumb_url.
                </div>
              ) : (
                dbRows.map((row) => (
                  <button
                    key={row.external_id}
                    type="button"
                    onClick={() => selectDbThumb(row)}
                    className="group overflow-hidden rounded-md border border-slate-200 bg-white text-left hover:border-slate-900 cursor-pointer"
                  >
                    <img
                      src={row.thumb_url}
                      alt={row.title}
                      className="h-28 w-full object-cover bg-slate-100"
                      loading="lazy"
                    />
                    <div className="p-2 text-[11px]">
                      <p className="font-mono text-slate-500 truncate">{row.external_id}</p>
                      <p className="truncate font-medium text-slate-900">{row.title}</p>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
