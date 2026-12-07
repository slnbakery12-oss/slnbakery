import React, { useRef, useState } from 'react';
import {
  DEFAULT_SHOWCASE_CROP,
  getShowcaseCropImageStyle,
  normalizeShowcaseCrop,
  type ShowcaseImageCrop,
} from '../data';

interface ShowcaseCropEditorProps {
  imageUrl: string;
  heading?: string;
  desktopCrop?: ShowcaseImageCrop | null;
  mobileCrop?: ShowcaseImageCrop | null;
  disabled?: boolean;
  onChange: (target: 'desktop' | 'mobile', crop: ShowcaseImageCrop) => void;
}

export const ShowcaseCropEditor: React.FC<ShowcaseCropEditorProps> = ({
  imageUrl,
  heading,
  desktopCrop,
  mobileCrop,
  disabled = false,
  onChange,
}) => {
  const [activeTab, setActiveTab] = useState<'desktop' | 'mobile'>('desktop');
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originCropX: number;
    originCropY: number;
  } | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);

  const normalizedDesktop = normalizeShowcaseCrop(desktopCrop);
  const normalizedMobile = normalizeShowcaseCrop(mobileCrop);
  const activeCrop = activeTab === 'desktop' ? normalizedDesktop : normalizedMobile;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originCropX: activeCrop.x,
      originCropY: activeCrop.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    const frame = frameRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !frame || disabled) return;

    const rect = frame.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    // Dragging right moves the focal point left so the image visibly follows the cursor/finger.
    const sensitivity = 100 / activeCrop.zoom;
    const deltaXPercent = ((e.clientX - drag.startX) / rect.width) * sensitivity;
    const deltaYPercent = ((e.clientY - drag.startY) / rect.height) * sensitivity;

    const nextCrop = normalizeShowcaseCrop({
      x: drag.originCropX - deltaXPercent,
      y: drag.originCropY - deltaYPercent,
      zoom: activeCrop.zoom,
    });
    onChange(activeTab, nextCrop);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStateRef.current?.pointerId === e.pointerId) {
      dragStateRef.current = null;
    }
  };

  const handleZoomChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (disabled) return;
    const nextZoom = Number(e.target.value);
    onChange(
      activeTab,
      normalizeShowcaseCrop({
        x: activeCrop.x,
        y: activeCrop.y,
        zoom: nextZoom,
      })
    );
  };

  const handleResetActive = () => {
    if (disabled) return;
    onChange(activeTab, { ...DEFAULT_SHOWCASE_CROP });
  };

  const handleResetAll = () => {
    if (disabled) return;
    onChange('desktop', { ...DEFAULT_SHOWCASE_CROP });
    onChange('mobile', { ...DEFAULT_SHOWCASE_CROP });
  };

  const activeStyle = getShowcaseCropImageStyle(activeCrop);
  const desktopPreviewStyle = getShowcaseCropImageStyle(normalizedDesktop);
  const mobilePreviewStyle = getShowcaseCropImageStyle(normalizedMobile);

  return (
    <div className="rounded-xl border border-[#e7ddd2] bg-[#faf6ef] p-3 sm:p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#796353]">
            Interactive Crop & Focal Editor
          </p>
          <p className="text-[11px] text-[#79695c]">
            Drag the image to reposition and adjust zoom independently for Desktop and Mobile. Original image is preserved.
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-[#dfd2c4] bg-white p-1" role="tablist" aria-label="Crop viewport mode">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'desktop'}
            disabled={disabled}
            onClick={() => setActiveTab('desktop')}
            className={`px-3 py-1 rounded-md text-xs font-medium transition ${
              activeTab === 'desktop'
                ? 'bg-[#734738] text-white shadow-xs'
                : 'text-[#6d5c50] hover:bg-[#faf6ef]'
            }`}
          >
            Desktop (5:4)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'mobile'}
            disabled={disabled}
            onClick={() => setActiveTab('mobile')}
            className={`px-3 py-1 rounded-md text-xs font-medium transition ${
              activeTab === 'mobile'
                ? 'bg-[#734738] text-white shadow-xs'
                : 'text-[#6d5c50] hover:bg-[#faf6ef]'
            }`}
          >
            Mobile (16:10)
          </button>
        </div>
      </div>

      {/* Interactive Crop Frame */}
      <div className="flex flex-col items-center">
        <div
          ref={frameRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className={`relative w-full overflow-hidden rounded-xl border-2 border-[#8b5943]/60 bg-[#ebe2d5] shadow-xs select-none touch-none ${
            disabled ? 'cursor-not-allowed opacity-70' : 'cursor-grab active:cursor-grabbing'
          } ${activeTab === 'desktop' ? 'max-w-[340px] aspect-[5/4]' : 'max-w-[380px] aspect-[16/10]'}`}
          aria-label={`${activeTab === 'desktop' ? 'Desktop' : 'Mobile'} interactive crop area`}
        >
          <img
            src={imageUrl}
            alt={heading || 'Showcase crop preview'}
            draggable={false}
            style={activeStyle}
            className="h-full w-full object-cover pointer-events-none select-none"
          />
          <div className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-black/10" />
          <span className="pointer-events-none absolute top-2 left-2 rounded-full bg-[#432e26]/80 px-2.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-xs">
            Drag to reposition ({activeTab === 'desktop' ? 'Desktop' : 'Mobile'})
          </span>
        </div>
      </div>

      {/* Zoom & Reset Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#e6dace] bg-white px-3 py-2.5">
        <label className="flex flex-1 min-w-[180px] items-center gap-3 text-xs font-medium text-[#443026]">
          <span className="shrink-0">Zoom ({activeCrop.zoom.toFixed(2)}×)</span>
          <input
            type="range"
            min={1}
            max={2.5}
            step={0.05}
            value={activeCrop.zoom}
            disabled={disabled}
            onChange={handleZoomChange}
            aria-label={`${activeTab} zoom level`}
            className="w-full accent-[#734738] cursor-pointer"
          />
        </label>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={disabled}
            onClick={handleResetActive}
            className="rounded-md border border-[#d6c3ae] bg-[#faf6ef] px-2.5 py-1 text-xs font-medium text-[#734738] hover:bg-[#f2e7db] disabled:opacity-50"
          >
            Reset {activeTab === 'desktop' ? 'Desktop' : 'Mobile'}
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={handleResetAll}
            className="rounded-md border border-[#e6dace] bg-white px-2.5 py-1 text-xs text-[#79695c] hover:bg-[#faf6ef] disabled:opacity-50"
          >
            Reset Both
          </button>
        </div>
      </div>

      {/* Separate Live Previews for Desktop and Mobile */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
        <div className="rounded-lg border border-[#e6dace] bg-white p-2.5">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-semibold text-[#443026]">Desktop Hero Preview</span>
            <span className="text-[10px] text-[#79695c] font-mono">
              {Math.round(normalizedDesktop.x)}%, {Math.round(normalizedDesktop.y)}% · {normalizedDesktop.zoom.toFixed(1)}×
            </span>
          </div>
          <div className="relative w-full aspect-[5/4] overflow-hidden rounded-lg border border-[#e3d7c9] bg-[#ebe2d5]">
            <img
              src={imageUrl}
              alt="Desktop hero preview"
              draggable={false}
              style={desktopPreviewStyle}
              className="h-full w-full object-cover"
            />
          </div>
        </div>

        <div className="rounded-lg border border-[#e6dace] bg-white p-2.5">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-semibold text-[#443026]">Mobile Hero Preview</span>
            <span className="text-[10px] text-[#79695c] font-mono">
              {Math.round(normalizedMobile.x)}%, {Math.round(normalizedMobile.y)}% · {normalizedMobile.zoom.toFixed(1)}×
            </span>
          </div>
          <div className="relative w-full aspect-[16/10] overflow-hidden rounded-lg border border-[#e3d7c9] bg-[#ebe2d5]">
            <img
              src={imageUrl}
              alt="Mobile hero preview"
              draggable={false}
              style={mobilePreviewStyle}
              className="h-full w-full object-cover"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
