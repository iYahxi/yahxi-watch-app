import { useEffect, useState } from 'react';

export default function SplashScreen({ onDone }) {
  const [fading, setFading] = useState(false);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 768 || window.innerHeight > window.innerWidth : false
  );

  useEffect(() => {
    const onResize = () => {
      setIsMobile(window.innerWidth <= 768 || window.innerHeight > window.innerWidth);
    };
    window.addEventListener('resize', onResize);
    const fadeTimer = setTimeout(() => setFading(true), 1250);
    const doneTimer = setTimeout(() => onDone?.(), 1700);
    return () => {
      window.removeEventListener('resize', onResize);
      clearTimeout(fadeTimer);
      clearTimeout(doneTimer);
    };
  }, [onDone]);

  return (
    <div className={`splash-overlay ${isMobile ? 'mobile-art' : 'desktop-art'} ${fading ? 'fading' : ''}`}>
      <div className="splash-loader">
        <div className="splash-bar">
          <div className="splash-bar-fill" />
        </div>
        <span style={{ fontSize: '0.86rem', opacity: 0.85, fontWeight: 600 }}>
          Yahxi Watch hazırlanıyor...
        </span>
      </div>
    </div>
  );
}
