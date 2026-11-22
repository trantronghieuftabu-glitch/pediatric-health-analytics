import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { useWords } from "../state/locale";

/** Existing local illustration assets; no real patients or remote image service. */
export const signInImages = [
  { src: "/assets/login/pediatric-consultation.webp", width: 1122, height: 1402, position: "50% 48%",
    vi: "Bác sĩ cùng phụ huynh và trẻ em tại phòng khám.", en: "A doctor with a parent and child at a clinic." },
  { src: "/assets/login/parent-child-lounge.webp", width: 960, height: 1200, position: "50% 42%",
    vi: "Mẹ và con trong không gian chăm sóc sức khỏe.", en: "A mother and child in a healthcare lounge." },
  { src: "/assets/login/pediatric-clinic.webp", width: 960, height: 1200, position: "50% 48%",
    vi: "Không gian phòng khám nhi sáng và thân thiện.", en: "A bright and welcoming pediatric clinic." },
] as const;

function useGalleryEnvironment() {
  const [environment, setEnvironment] = useState({ visible: document.visibilityState !== "hidden", reduced: true, wide: false });
  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)"), narrow = window.matchMedia?.("(max-width: 700px)");
    const update = () => setEnvironment({ visible: document.visibilityState !== "hidden", reduced: reduced?.matches ?? false, wide: !narrow?.matches });
    update(); reduced?.addEventListener("change", update); narrow?.addEventListener("change", update); document.addEventListener("visibilitychange", update);
    return () => { reduced?.removeEventListener("change", update); narrow?.removeEventListener("change", update); document.removeEventListener("visibilitychange", update); };
  }, []);
  return environment;
}

export function SignInGallery() {
  const { say } = useWords(), environment = useGalleryEnvironment();
  const [active, setActive] = useState(0), [ready, setReady] = useState<number[]>([]), [failed, setFailed] = useState<number[]>([]);
  const [paused, setPaused] = useState(false), [hovered, setHovered] = useState(false), [focused, setFocused] = useState(false);
  const available = useMemo(() => ready.filter(index => !failed.includes(index)), [ready, failed]);
  const rotating = environment.visible && environment.wide && !environment.reduced && !paused && !hovered && !focused && available.length > 1;
  useEffect(() => {
    if (failed.includes(active) && available.length) setActive(available[0]);
  }, [active, available, failed]);
  useEffect(() => {
    if (!rotating) return;
    const timer = window.setTimeout(() => setActive(current => {
      for (let step = 1; step <= signInImages.length; step++) { const next = (current + step) % signInImages.length; if (available.includes(next)) return next; }
      return current;
    }), 6500);
    return () => window.clearTimeout(timer);
  }, [rotating, active, available]);
  function move(direction: number) {
    setPaused(true);
    for (let step = 1; step <= signInImages.length; step++) {
      const next = (active + direction * step + signInImages.length) % signInImages.length;
      if (available.includes(next)) { setActive(next); break; }
    }
  }
  return <section className="mc-signin-gallery" role="region" aria-roledescription={say("Trình chiếu ảnh", "Carousel")} aria-label={say("Không gian chăm sóc trẻ em", "Pediatric care gallery")}
    onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)} onFocusCapture={() => setFocused(true)}
    onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false); }}
    onKeyDown={event => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); move(event.key === "ArrowLeft" ? -1 : 1); } }}>
    {signInImages.map((image, index) => <img key={image.src} src={image.src} width={image.width} height={image.height} decoding="async"
      alt={index === active ? say("Ảnh minh họa: ", "Illustration: ") + say(image.vi, image.en) : ""}
      aria-hidden={index !== active} data-active={index === active && !failed.includes(index)} style={{ objectPosition: image.position }}
      onLoad={() => setReady(current => current.includes(index) ? current : [...current, index])}
      onError={() => setFailed(current => current.includes(index) ? current : [...current, index])} />)}
    {failed.length === signInImages.length && <p className="mc-gallery-unavailable">{say("Ảnh minh họa hiện chưa tải được.", "Illustrations could not be loaded.")}</p>}
    <div className="mc-gallery-footer"><p>{say("Ảnh minh họa, không phải bệnh nhân của hệ thống.", "Illustrative images, not patients of the system.")}</p>
      <div className="mc-gallery-controls">
        <button type="button" disabled={available.length < 2} aria-label={say("Ảnh trước", "Previous image")} onClick={() => move(-1)}><ChevronLeft size={18} /></button>
        <div className="mc-gallery-dots" aria-label={say("Chọn ảnh", "Choose image")}>{signInImages.map((image, index) => <button key={image.src} type="button" disabled={!available.includes(index)}
          aria-label={`${say("Ảnh", "Image")} ${index + 1}: ${say(image.vi, image.en)}`} aria-pressed={active === index} onClick={() => { setActive(index); setPaused(true); }}><span /></button>)}</div>
        <button type="button" disabled={available.length < 2} aria-label={say("Ảnh tiếp theo", "Next image")} onClick={() => move(1)}><ChevronRight size={18} /></button>
        <button type="button" disabled={environment.reduced || available.length < 2} aria-label={paused ? say("Tiếp tục chuyển ảnh", "Resume slideshow") : say("Tạm dừng chuyển ảnh", "Pause slideshow")} aria-pressed={paused}
          onClick={() => setPaused(value => !value)}>{paused ? <Play size={15} /> : <Pause size={15} />}</button>
      </div>
    </div>
  </section>;
}
