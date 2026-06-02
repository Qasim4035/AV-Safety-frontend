import React, { useState, useEffect, useRef } from 'react';
import { Camera, Navigation, Gauge as GaugeIcon, Crosshair } from 'lucide-react';
import './index.css';

// Known real-world heights (meters) for distance estimation
const KNOWN_HEIGHTS = {
  person: 1.7,
  car: 1.5,
  truck: 2.5,
  bus: 3.0,
  bicycle: 1.0,
  motorcycle: 1.2,
  bottle: 0.25,
  chair: 0.9,
  default: 1.0,
};
// Focal length in pixels (calibrated for standard laptop webcam ~600px)
const FOCAL_LENGTH = 600;

function estimateDistance(className, bboxHeight) {
  const realHeight = KNOWN_HEIGHTS[className] || KNOWN_HEIGHTS.default;
  const dist = (realHeight * FOCAL_LENGTH) / bboxHeight;
  return Math.max(0.3, Math.min(dist, 50)); // clamp between 0.3m and 50m
}

const Gauge = ({ speed }) => {
  const radius = 120;
  const strokeWidth = 14;
  const normalizedRadius = radius - strokeWidth * 2;
  const circumference = normalizedRadius * 2 * Math.PI;
  const strokeDashoffset = circumference - (speed / 120) * (circumference / 2);

  return (
    <div className="gauge-container">
      <svg height="200" width="280" style={{ transform: 'rotate(180deg)' }}>
        <defs>
          <linearGradient id="gaugeGradient" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#ef4444" />
            <stop offset="50%" stopColor="#fbbf24" />
            <stop offset="100%" stopColor="#4ade80" />
          </linearGradient>
        </defs>
        <circle stroke="rgba(255,255,255,0.1)" fill="transparent" strokeWidth={strokeWidth}
          strokeDasharray={circumference + ' ' + circumference}
          style={{ strokeDashoffset: circumference / 2 }}
          r={normalizedRadius} cx="140" cy="140" strokeLinecap="round" />
        <circle stroke="url(#gaugeGradient)" fill="transparent" strokeWidth={strokeWidth}
          strokeDasharray={circumference + ' ' + circumference}
          style={{ strokeDashoffset, transition: 'stroke-dashoffset 1s ease' }}
          r={normalizedRadius} cx="140" cy="140" strokeLinecap="round" />
      </svg>
      <div className="gauge-text">
        <span className="speed-val">{speed}</span>
        <span className="speed-unit">KM/H</span>
      </div>
    </div>
  );
};

function App() {
  const [telemetry, setTelemetry] = useState({ detections: [], alerts: [], plates: [] });
  const [usingBrowserCam, setUsingBrowserCam] = useState(false);
  const [isStopped, setIsStopped] = useState(false);
  const [modelLoaded, setModelLoaded] = useState(false);
  const [activeTab, setActiveTab] = useState('speedmet');

  // Live detection state
  const [nearestDist, setNearestDist] = useState(null);
  const [detectedLabel, setDetectedLabel] = useState('');
  const [accuracy, setAccuracy] = useState(94);
  const [lidar, setLidar] = useState(35);
  const [simSpeed, setSimSpeed] = useState(60);

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const modelRef = useRef(null);
  const detectLoopRef = useRef(null);
  const stopRef = useRef(false);

  // Animate gauges smoothly (only when not stopped)
  useEffect(() => {
    const interval = setInterval(() => {
      if (!isStopped) {
        setSimSpeed(prev => Math.max(50, Math.min(70, prev + (Math.random() * 4 - 2))));
        setLidar(prev => Math.max(30, Math.min(40, prev + (Math.random() * 2 - 1))));
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [isStopped]);

  // Load COCO-SSD model from CDN (loaded in index.html via <script>)
  useEffect(() => {
    const loadModel = async () => {
      try {
        // window.cocoSsd is available from the CDN script in index.html
        if (window.cocoSsd) {
          modelRef.current = await window.cocoSsd.load();
          setModelLoaded(true);
          console.log('COCO-SSD model loaded!');
        }
      } catch (err) {
        console.error('Model load error:', err);
      }
    };
    // Wait for CDN scripts to finish loading
    const timer = setTimeout(loadModel, 1500);
    return () => clearTimeout(timer);
  }, []);

  // Run detection loop on browser camera video
  const runDetection = async () => {
    if (!modelRef.current || !videoRef.current || !canvasRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');

    if (video.readyState !== 4) {
      detectLoopRef.current = requestAnimationFrame(runDetection);
      return;
    }

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const predictions = await modelRef.current.detect(video);

    let minDist = Infinity;
    let closestLabel = '';

    predictions.forEach(pred => {
      const [x, y, w, h] = pred.bbox;
      const dist = estimateDistance(pred.class, h);
      const conf = Math.round(pred.score * 100);

      // Update accuracy widget
      setAccuracy(conf);

      if (dist < minDist) {
        minDist = dist;
        closestLabel = pred.class;
      }

      // Draw bounding box
      const boxColor = dist < 1.5 ? '#ef4444' : dist < 3 ? '#fbbf24' : '#4ade80';
      ctx.strokeStyle = boxColor;
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, w, h);

      // Label background
      ctx.fillStyle = boxColor;
      ctx.fillRect(x, y - 24, w, 24);
      ctx.fillStyle = '#000';
      ctx.font = 'bold 14px Inter';
      ctx.fillText(`${pred.class} ${dist.toFixed(1)}m (${conf}%)`, x + 4, y - 6);
    });

    if (predictions.length > 0) {
      setNearestDist(minDist);
      setDetectedLabel(closestLabel);
    } else {
      setNearestDist(null);
      setDetectedLabel('');
    }

    detectLoopRef.current = requestAnimationFrame(runDetection);
  };

  // Start browser camera
  const startBrowserCamera = () => {
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then(stream => {
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.onloadedmetadata = () => {
            videoRef.current.play();
            setUsingBrowserCam(true);
            // Start detection once video is ready
            if (modelRef.current) {
              detectLoopRef.current = requestAnimationFrame(runDetection);
            } else {
              // Wait for model then start
              const wait = setInterval(() => {
                if (modelRef.current) {
                  clearInterval(wait);
                  detectLoopRef.current = requestAnimationFrame(runDetection);
                }
              }, 500);
            }
          };
        }
      })
      .catch(err => console.error('Camera error:', err));
  };

  const stopBrowserCamera = () => {
    if (detectLoopRef.current) cancelAnimationFrame(detectLoopRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }
    if (canvasRef.current) {
      const ctx = canvasRef.current.getContext('2d');
      ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    }
    setUsingBrowserCam(false);
  };

  // Automatically start browser camera on load
  useEffect(() => {
    if (!stopRef.current) {
      startBrowserCamera();
    }
    return () => stopBrowserCamera();
  }, []);

  // Nearest obstacle from TFJS
  const displayDist = nearestDist;

  const distColor = displayDist !== null
    ? displayDist < 1.5 ? '#ef4444' : displayDist < 3 ? '#fbbf24' : '#d1fae5'
    : '#d1fae5';

  return (
    <div className="app-container">
      <header className="header">
        <h1>AV Privacy Monitor</h1>
        <div className="status-badge">
          <div className="status-dot" style={{
            backgroundColor: usingBrowserCam ? '#fbbf24' : '#ef4444',
            boxShadow: `0 0 8px ${usingBrowserCam ? '#fbbf24' : '#ef4444'}`
          }}></div>
          <span>{usingBrowserCam ? `Live Cam${modelLoaded ? ' + AI' : ''}` : 'Connecting...'}</span>
        </div>
      </header>

      {/* Main Content Area based on Tab */}
      {activeTab === 'speedmet' && (
        <>
          <Gauge speed={Math.round(simSpeed)} />

          {/* Live Video Feed */}
          <div className="video-feed">
            <div style={{ position: 'relative', width: '100%', height: '100%' }}>
              <video ref={videoRef} autoPlay playsInline muted
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: usingBrowserCam ? 'block' : 'none' }} />
              <canvas ref={canvasRef}
                style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', objectFit: 'cover', display: usingBrowserCam ? 'block' : 'none' }} />
              {!usingBrowserCam && (
                <div className="video-placeholder">
                  <Camera size={48} opacity={0.5} />
                  <p>Starting camera...</p>
                </div>
              )}
            </div>
          </div>

          <div className="widget-grid">
            <div className="widget block-green">
              <span className="label">Obstacle Distance</span>
              <span className="value" style={{ color: distColor, transition: 'color 0.5s' }}>
                {displayDist !== null ? `${displayDist.toFixed(1)} m` : '-- m'}
              </span>
              {detectedLabel && (
                <span style={{ fontSize: '12px', opacity: 0.7, marginTop: '4px' }}>{detectedLabel} detected</span>
              )}
            </div>

            <div className="widget block-purple">
              <span className="label">LIDAR Range</span>
              <span className="value">{Math.round(lidar)}°</span>
            </div>

            <div className="widget block-pink">
              <span className="label">Object Detection</span>
              <span className="value">
                {accuracy}% <span style={{ fontSize: '14px', fontWeight: 600 }}>Accuracy</span>
              </span>
            </div>

              <div
              className={`action-btn ${isStopped ? 'btn-green' : 'btn-yellow'}`}
              onClick={() => {
                if (!isStopped) {
                  // STOP everything
                  stopRef.current = true;
                  stopBrowserCamera();
                  setUsingBrowserCam(false);
                  setNearestDist(null);
                  setDetectedLabel('');
                  setSimSpeed(0);
                  setLidar(0);
                  setAccuracy(0);
                  setIsStopped(true);
                } else {
                  // RESUME — reload the page to restart everything cleanly
                  window.location.reload();
                }
              }}
              style={{ cursor: 'pointer', gridColumn: 'span 2' }}
            >
              {isStopped ? '▶ Start Again' : '⏹ Stop Simulation'}
            </div>
          </div>
        </>
      )}

      {activeTab === 'camera' && (
        <div className="video-feed" style={{ height: '400px', flex: 1 }}>
          <div style={{ position: 'relative', width: '100%', height: '100%' }}>
            <video ref={videoRef} autoPlay playsInline muted
              style={{ width: '100%', height: '100%', objectFit: 'cover', display: usingBrowserCam ? 'block' : 'none' }} />
            <canvas ref={canvasRef}
              style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', objectFit: 'cover', display: usingBrowserCam ? 'block' : 'none' }} />
            {!usingBrowserCam && (
              <div className="video-placeholder">
                <Camera size={48} opacity={0.5} />
                <p>Starting camera...</p>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'sensor' && (
        <div style={{ flex: 1, backgroundColor: '#1e3323', borderRadius: '16px', padding: '20px', marginBottom: '20px', overflowY: 'auto' }}>
          <h2 style={{ marginTop: 0, color: '#a7f3d0' }}>Sensor Data Logs</h2>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '15px', marginBottom: '20px' }}>
            <div style={{ backgroundColor: '#2b4933', padding: '15px', borderRadius: '12px' }}>
              <span style={{ fontSize: '12px', opacity: 0.8 }}>LIDAR Status</span>
              <div style={{ fontSize: '24px', fontWeight: 'bold' }}>{isStopped ? 'Offline' : 'Active'}</div>
            </div>
            <div style={{ backgroundColor: '#2b4933', padding: '15px', borderRadius: '12px' }}>
              <span style={{ fontSize: '12px', opacity: 0.8 }}>FOV Sweep</span>
              <div style={{ fontSize: '24px', fontWeight: 'bold' }}>{Math.round(lidar)}°</div>
            </div>
          </div>
          
          <h3 style={{ borderBottom: '1px solid #315b40', paddingBottom: '10px', color: '#e0f2fe' }}>Real-time Detections</h3>
          {detectedLabel ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '15px', backgroundColor: '#315b40', borderRadius: '8px', alignItems: 'center' }}>
              <span style={{ textTransform: 'capitalize', fontWeight: 'bold', fontSize: '18px' }}>
                {detectedLabel}
              </span>
              <span style={{ color: distColor, fontSize: '18px', fontWeight: 'bold' }}>
                {displayDist !== null ? displayDist.toFixed(1) : '--'} m
              </span>
            </div>
          ) : (
            <p style={{ opacity: 0.5, textAlign: 'center', marginTop: '30px' }}>No objects currently in view</p>
          )}
        </div>
      )}

      {activeTab === 'location' && (
        <div style={{ flex: 1, backgroundColor: '#fed7aa', borderRadius: '16px', overflow: 'hidden', marginBottom: '20px' }}>
          <div className="map-mockup" style={{ opacity: usingBrowserCam ? 1 : 0.5 }}>
            <div className="map-dot"></div>
          </div>
        </div>
      )}

      <nav className="bottom-nav">
        <div className={`nav-item ${activeTab === 'speedmet' ? 'active' : ''}`} onClick={() => setActiveTab('speedmet')}><GaugeIcon size={24} /><span>Speedmet</span></div>
        <div className={`nav-item ${activeTab === 'sensor' ? 'active' : ''}`} onClick={() => setActiveTab('sensor')}><Crosshair size={24} /><span>Sensor Data</span></div>
        <div className={`nav-item ${activeTab === 'camera' ? 'active' : ''}`} onClick={() => setActiveTab('camera')}><Camera size={24} /><span>Camera</span></div>
        <div className={`nav-item ${activeTab === 'location' ? 'active' : ''}`} onClick={() => setActiveTab('location')}><Navigation size={24} /><span>Location</span></div>
      </nav>
    </div>
  );
}

export default App;
