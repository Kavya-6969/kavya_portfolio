import { useEffect, useRef, type RefObject } from 'react';
import { PROJECTS } from '../data/projects';
import { PORTFOLIO_CONTENT } from '../portrait/content';

interface SelectedWorksProps {
  layerRef: RefObject<HTMLDivElement | null>;
  eyebrowRef: RefObject<HTMLParagraphElement | null>;
  trackRef: RefObject<HTMLDivElement | null>;
  closingRef: RefObject<HTMLParagraphElement | null>;
  onCardHoverChange: (hovered: boolean) => void;
}

export function SelectedWorks({
  layerRef,
  eyebrowRef,
  trackRef,
  closingRef,
  onCardHoverChange,
}: SelectedWorksProps) {
  const cardRefs = useRef<Array<HTMLAnchorElement | null>>([]);
  const videoRefs = useRef<Array<HTMLVideoElement | null>>([]);

  useEffect(() => {
    const videos = videoRefs.current;
    const cards = cardRefs.current;

    if (typeof IntersectionObserver === 'undefined') {
      videos.forEach((video) => {
        if (video) void video.play().catch(() => {});
      });
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const idxAttr = (entry.target as HTMLElement).dataset.projectIndex;
          const idx = idxAttr ? Number(idxAttr) : -1;
          const video = idx >= 0 ? videos[idx] : null;
          if (!video) continue;

          if (entry.isIntersecting) {
            void video.play().catch(() => {});
          } else {
            video.pause();
          }
        }
      },
      {
        root: null,
        rootMargin: '80px 260px',
        threshold: 0.01,
      },
    );

    cards.forEach((card) => {
      if (card) observer.observe(card);
    });

    return () => {
      observer.disconnect();
      videos.forEach((video) => {
        video?.pause();
      });
    };
  }, []);

  return (
    <div className="works-layer" ref={layerRef}>
      <p className="works-eyebrow" ref={eyebrowRef}>
        {PORTFOLIO_CONTENT.selectedWorksEyebrow}
      </p>

      <div className="works-viewport">
        <div className="works-track" ref={trackRef}>
          {PROJECTS.map((project, index) => (
            <a
              key={project.id}
              ref={(el) => {
                cardRefs.current[index] = el;
              }}
              data-project-index={index}
              className="works-card"
              href={project.url}
              target={project.url === '#' ? undefined : '_blank'}
              rel={project.url === '#' ? undefined : 'noopener noreferrer'}
              aria-label={`${project.title} (${project.year})`}
              onClick={(event) => {
                if (project.url === '#') event.preventDefault();
              }}
              onPointerEnter={() => onCardHoverChange(true)}
              onPointerLeave={() => onCardHoverChange(false)}
              onPointerCancel={() => onCardHoverChange(false)}
            >
              <div className="works-card__frame">
                <video
                  ref={(el) => {
                    videoRefs.current[index] = el;
                  }}
                  className="works-card__video"
                  src={project.video}
                  loop
                  muted
                  playsInline
                  preload="metadata"
                  disablePictureInPicture
                />
              </div>
              <div className="works-card__meta">
                <span className="works-card__title">{project.title}</span>
                <span className="works-card__year">{project.year}</span>
              </div>
            </a>
          ))}
        </div>
      </div>

      <p className="works-closing" ref={closingRef}>
        {PORTFOLIO_CONTENT.closingStatement}
      </p>
    </div>
  );
}
