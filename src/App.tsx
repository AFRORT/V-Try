import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import Webcam from 'react-webcam';
import { GoogleGenAI, Type } from '@google/genai';
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import ReactMarkdown from 'react-markdown';
import { Camera, Sparkles, MessageSquare, Shirt, ChevronLeft, ChevronRight, Loader2, Send, ExternalLink, RefreshCw, User, ThumbsUp, ThumbsDown, CheckCircle2, Columns, X, CheckSquare, Square, Search, Watch, Footprints, Layers, Plus } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import ThreeDViewer from './components/ThreeDViewer';

// Utility for Tailwind classes
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Initialize Gemini
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// Types
type AnalysisResult = {
  skinTone: string;
  bodyShape: string;
  bodySize: string;
  estimatedDressSize: string;
  faceShape: string;
  detectedFabric?: string;
  fabricQuality: string;
  overallAnalysis: string;
  psychologicalProfile: string;
  colorTheoryAnalysis: string;
  recommendedColors: { name: string; hex: string; psychology: string }[];
  recommendedOutfits: { 
    type: string; 
    description: string; 
    colorHex: string; 
    searchQuery: string;
    fabricType: string;
    occasion: string;
    fabricQualityScore?: number;
    styleConsistencyScore?: number;
    occasionSuitabilityScore?: number;
    stylingAdvice: {
      general: string;
      accessories: string;
      shoes: string;
      layering: string;
    };
  }[];
};

type ChatMessage = {
  role: 'user' | 'model';
  parts: { text: string }[];
};

const ScoreBar = ({ label, score }: { label: string, score?: number }) => {
  if (score === undefined) return null;
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between items-center">
        <span className="text-xs font-medium text-neutral-400">{label}</span>
        <span className="text-xs font-bold text-indigo-400">{score}/10</span>
      </div>
      <div className="h-2 bg-neutral-800 rounded-full overflow-hidden">
        <div 
          className="h-full bg-indigo-500 rounded-full transition-all duration-1000"
          style={{ width: `${(score / 10) * 100}%` }}
        />
      </div>
    </div>
  );
};

const WARDROBE_CATALOG = {
  tops: ['White Cotton T-Shirt', 'Silk Button-Down Blouse', 'Chunky Knit Sweater', 'Tailored Blazer', 'Denim Jacket', 'Graphic Tee', 'Linen Shirt'],
  bottoms: ['Straight Leg Jeans', 'Tailored Trousers', 'Pleated Midi Skirt', 'Leather Pants', 'Chino Shorts', 'A-Line Skirt', 'Joggers'],
  accessories: ['Leather Belt', 'Silk Scarf', 'Minimalist Watch', 'Statement Necklace', 'Canvas Tote Bag', 'Sunglasses', 'Beanie']
};

export default function App() {
  // State
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [activeTab, setActiveTab] = useState<'analysis' | 'chat' | 'wardrobe' | 'discover'>('analysis');
  const [selectedOutfitIndex, setSelectedOutfitIndex] = useState(0);
  const [handPosition, setHandPosition] = useState<{ x: number; y: number } | null>(null);
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([
    { role: 'model', parts: [{ text: "Hi! I'm your AI Stylist. Once you've analyzed your look, ask me anything about fashion, colors, or how to style your new recommendations!" }] }
  ]);
  const [chatInput, setChatInput] = useState('');
  const [isChatting, setIsChatting] = useState(false);
  const [isMediaPipeReady, setIsMediaPipeReady] = useState(false);
  const [feedbackState, setFeedbackState] = useState<Record<number, { liked?: boolean, comment?: string, submitted?: boolean }>>({});
  const [outfitImages, setOutfitImages] = useState<Record<number, string>>({});
  const [isGeneratingImage, setIsGeneratingImage] = useState<Record<number, boolean>>({});
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [reimaginedImage, setReimaginedImage] = useState<string | null>(null);
  const [isReimagining, setIsReimagining] = useState(false);
  const [selectedTargetFabric, setSelectedTargetFabric] = useState<string>('Silk');
  const [compareSelection, setCompareSelection] = useState<number[]>([]);
  const [showComparison, setShowComparison] = useState(false);
  const [showBuilder, setShowBuilder] = useState(false);
  const [customOutfit, setCustomOutfit] = useState({
    top: '',
    bottom: '',
    accessory: '',
    colorHex: '#ffffff'
  });
  const [tryOnImages, setTryOnImages] = useState<Record<number, string>>({});
  const [isTryingOn, setIsTryingOn] = useState<Record<number, boolean>>({});
  const [cursorPos, setCursorPos] = useState<{x: number, y: number} | null>(null);
  const [isPinching, setIsPinching] = useState(false);
  const [swipeDirection, setSwipeDirection] = useState<'left' | 'right' | null>(null);
  const [wardrobeSearchQuery, setWardrobeSearchQuery] = useState('');
  const [isDiscovering, setIsDiscovering] = useState(false);

  // Refs
  const webcamRef = useRef<Webcam>(null);
  const handLandmarkerRef = useRef<HandLandmarker | null>(null);
  const lastVideoTimeRef = useRef(-1);
  const detectLoopStarted = useRef(false);
  const xHistory = useRef<number[]>([]);
  const lastSwipeTime = useRef(0);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const smoothedCursorRef = useRef({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
  const wasPinchingRef = useRef(false);
  const lastClickTimeRef = useRef(0);
  const analysisRef = useRef<AnalysisResult | null>(null);

  useEffect(() => {
    analysisRef.current = analysis;
  }, [analysis]);

  const filteredOutfits = useMemo(() => {
    if (!analysis) return [];
    if (!wardrobeSearchQuery.trim()) return analysis.recommendedOutfits;
    
    const query = wardrobeSearchQuery.toLowerCase();
    return analysis.recommendedOutfits.filter(outfit => 
      outfit.type.toLowerCase().includes(query) ||
      outfit.colorHex.toLowerCase().includes(query) ||
      outfit.occasion.toLowerCase().includes(query) ||
      outfit.description.toLowerCase().includes(query) ||
      outfit.fabricType.toLowerCase().includes(query)
    );
  }, [analysis, wardrobeSearchQuery]);

  const filteredOutfitsRef = useRef(filteredOutfits);
  useEffect(() => {
    filteredOutfitsRef.current = filteredOutfits;
  }, [filteredOutfits]);

  // Initialize MediaPipe
  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const vision = await FilesetResolver.forVisionTasks(
          "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3/wasm"
        );
        const handLandmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: `https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`,
            delegate: "GPU"
          },
          runningMode: "VIDEO",
          numHands: 1
        });
        if (active) {
          handLandmarkerRef.current = handLandmarker;
          setIsMediaPipeReady(true);
        }
      } catch (error) {
        console.error("Failed to initialize MediaPipe:", error);
      }
    };
    init();
    return () => {
      active = false;
      if (handLandmarkerRef.current) {
        handLandmarkerRef.current.close();
      }
    };
  }, []);

  // Detection Loop
  const detect = useCallback(() => {
    if (webcamRef.current && webcamRef.current.video && handLandmarkerRef.current) {
      const video = webcamRef.current.video;
      if (video.currentTime !== lastVideoTimeRef.current && video.readyState >= 2) {
        lastVideoTimeRef.current = video.currentTime;
        try {
          const results = handLandmarkerRef.current.detectForVideo(video, performance.now());
          if (results.landmarks && results.landmarks.length > 0) {
            const indexTip = results.landmarks[0][8]; // Index finger tip
            const thumbTip = results.landmarks[0][4]; // Thumb tip

            // Map to screen coordinates with a slight scale factor to make reaching edges easier
            const scale = 1.5;
            const rawX = (0.5 + ((1 - indexTip.x) - 0.5) * scale) * window.innerWidth;
            const rawY = (0.5 + (indexTip.y - 0.5) * scale) * window.innerHeight;

            // Clamp to screen
            const targetX = Math.max(0, Math.min(window.innerWidth, rawX));
            const targetY = Math.max(0, Math.min(window.innerHeight, rawY));

            // Smooth
            smoothedCursorRef.current.x += (targetX - smoothedCursorRef.current.x) * 0.3;
            smoothedCursorRef.current.y += (targetY - smoothedCursorRef.current.y) * 0.3;

            setCursorPos({ x: smoothedCursorRef.current.x, y: smoothedCursorRef.current.y });

            // Pinch detection
            const dx = indexTip.x - thumbTip.x;
            const dy = indexTip.y - thumbTip.y;
            const dz = indexTip.z - thumbTip.z;
            const distance = Math.sqrt(dx*dx + dy*dy + dz*dz);

            const isCurrentlyPinching = distance < 0.05; // Pinch threshold
            setIsPinching(isCurrentlyPinching);

            const now = Date.now();
            if (isCurrentlyPinching && !wasPinchingRef.current && now - lastClickTimeRef.current > 500) {
              lastClickTimeRef.current = now;
              // Trigger click
              setTimeout(() => {
                const el = document.elementFromPoint(smoothedCursorRef.current.x, smoothedCursorRef.current.y);
                if (el) {
                  const clickable = el.closest('button, a, input, [role="button"], .cursor-pointer') as HTMLElement;
                  if (clickable) {
                    clickable.click();
                  } else {
                    (el as HTMLElement).click();
                  }
                }
              }, 0);
            }
            wasPinchingRef.current = isCurrentlyPinching;

            // Keep old swipe logic as fallback or remove it? Let's keep it for now
            setHandPosition({ x: indexTip.x, y: indexTip.y });
            handleGesture(indexTip.x);
          } else {
            setHandPosition(null);
            setCursorPos(null);
            setIsPinching(false);
            wasPinchingRef.current = false;
            xHistory.current = [];
          }
        } catch (error) {
          console.error("Detection error:", error);
        }
      }
    }
    requestAnimationFrame(detect);
  }, [analysis]); // Re-bind when analysis changes so swipe works

  const handleGesture = (x: number) => {
    const now = Date.now();
    
    xHistory.current.push(x);
    // Keep the last 15 frames (approx 250ms at 60fps)
    if (xHistory.current.length > 15) {
      xHistory.current.shift();
    }

    if (now - lastSwipeTime.current < 700) return; // Cooldown

    if (xHistory.current.length >= 10) {
      const oldestX = xHistory.current[0];
      const newestX = xHistory.current[xHistory.current.length - 1];
      const delta = newestX - oldestX;

      // Camera is usually mirrored:
      // x=0 is right side of screen (user's right)
      // x=1 is left side of screen (user's left)
      // So if delta > 0.12, x increased, meaning hand moved to user's left (swipe left).
      // If delta < -0.12, x decreased, meaning hand moved to user's right (swipe right).
      if (delta > 0.12) { 
        handleSwipe('left');
        lastSwipeTime.current = now;
        xHistory.current = [];
      } else if (delta < -0.12) { 
        handleSwipe('right');
        lastSwipeTime.current = now;
        xHistory.current = [];
      }
    }
  };

  const handleSwipe = (direction: 'left' | 'right') => {
    setSwipeDirection(direction);
    setSelectedOutfitIndex(prev => {
      const currentAnalysis = analysisRef.current;
      const currentFiltered = filteredOutfitsRef.current;
      
      if (!currentAnalysis || currentFiltered.length === 0) return prev;
      
      const currentOutfit = currentAnalysis.recommendedOutfits[prev];
      let currentIndexInFiltered = currentFiltered.findIndex(o => o === currentOutfit);
      
      if (currentIndexInFiltered === -1) {
        currentIndexInFiltered = 0;
      }

      let nextIndexInFiltered = currentIndexInFiltered;
      if (direction === 'left') {
        nextIndexInFiltered = Math.min(currentFiltered.length - 1, currentIndexInFiltered + 1);
      } else {
        nextIndexInFiltered = Math.max(0, currentIndexInFiltered - 1);
      }

      const nextOutfit = currentFiltered[nextIndexInFiltered];
      const nextOriginalIndex = currentAnalysis.recommendedOutfits.findIndex(o => o === nextOutfit);
      
      return nextOriginalIndex !== -1 ? nextOriginalIndex : prev;
    });
  };

  const onUserMedia = () => {
    if (!detectLoopStarted.current) {
      detectLoopStarted.current = true;
      detect();
    }
  };

  const handleFeedbackChange = (index: number, field: string, value: any) => {
    setFeedbackState(prev => ({
      ...prev,
      [index]: { ...(prev[index] || {}), [field]: value }
    }));
  };

  const submitFeedback = (index: number) => {
    setFeedbackState(prev => ({
      ...prev,
      [index]: { ...(prev[index] || {}), submitted: true }
    }));
  };

  const generateOutfitImage = async (index: number, outfit: any) => {
    setIsGeneratingImage(prev => ({ ...prev, [index]: true }));
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash-image',
        contents: {
          parts: [
            {
              text: `A realistic, high-fashion product photography shot of a ${outfit.type}. Color: ${outfit.colorHex}. Description: ${outfit.description}. Fabric: ${outfit.fabricType}. Isolated on a clean solid white background, studio lighting, highly detailed, 8k resolution.`
            }
          ]
        },
        config: {
          // @ts-ignore - imageConfig is supported by the model but might not be in the types yet
          imageConfig: {
            aspectRatio: "3:4"
          }
        }
      });
      
      let base64 = '';
      for (const part of response.candidates?.[0]?.content?.parts || []) {
        if (part.inlineData) {
          base64 = part.inlineData.data;
          break;
        }
      }
      
      if (base64) {
        setOutfitImages(prev => ({ ...prev, [index]: `data:image/jpeg;base64,${base64}` }));
      }
    } catch (error) {
      console.error("Failed to generate image:", error);
    } finally {
      setIsGeneratingImage(prev => ({ ...prev, [index]: false }));
    }
  };

  useEffect(() => {
    if (activeTab === 'wardrobe' && analysis && analysis.recommendedOutfits[selectedOutfitIndex]) {
      const outfit = analysis.recommendedOutfits[selectedOutfitIndex];
      if (!outfitImages[selectedOutfitIndex] && !isGeneratingImage[selectedOutfitIndex]) {
        generateOutfitImage(selectedOutfitIndex, outfit);
      }
    }
  }, [activeTab, selectedOutfitIndex, analysis, outfitImages, isGeneratingImage]);

  // Analyze Body
  const analyzeBody = async () => {
    if (!webcamRef.current) return;
    const imageBase64 = webcamRef.current.getScreenshot();
    if (!imageBase64) return;

    setCapturedImage(imageBase64);
    setReimaginedImage(null);
    setIsAnalyzing(true);
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-pro-preview',
        contents: [
          {
            inlineData: {
              data: imageBase64.split(',')[1],
              mimeType: 'image/jpeg'
            }
          },
          "Analyze this person's physical appearance for fashion styling. Provide a detailed analysis including skin tone, body shape, body size (e.g., Petite, Average, Tall, Plus-size, Athletic build), estimated dress/clothing size (e.g., US 4-6, S/M, UK 8), face shape, and the fabric they are currently wearing. Include a highly detailed assessment of the fabric's perceived quality, texture, weight, and drape. Distinguish between high-quality and low-quality versions of the same fabric (e.g., premium Pima cotton vs. basic cotton, luxurious silk vs. synthetic satin) and use descriptive terms like 'luxurious sheen', 'subtle texture', 'structured drape', or 'prone to wrinkling'. Incorporate fashion psychology (enclothed cognition and color psychology) to explain how specific styles and colors can boost their confidence and mood. Apply advanced color theory (e.g., seasonal color analysis, complementary/analogous harmonies) to select a personalized color palette and explain the theory behind it. For each recommended color, provide its specific psychological impact. Then recommend 3 colors that suit them and 4 specific outfit types with fabric, occasion, and styling details. Return ONLY a JSON object."
        ],
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              skinTone: { type: Type.STRING, description: "e.g., Warm, Cool, Neutral, Olive" },
              bodyShape: { type: Type.STRING, description: "e.g., Hourglass, Pear, Rectangle, Apple, Inverted Triangle" },
              bodySize: { type: Type.STRING, description: "e.g., Petite, Average, Tall, Plus-size, Athletic build" },
              estimatedDressSize: { type: Type.STRING, description: "e.g., US 4-6, S/M, UK 8" },
              faceShape: { type: Type.STRING, description: "e.g., Oval, Round, Square, Heart, Diamond" },
              detectedFabric: { type: Type.STRING, description: "The specific primary fabric type they are currently wearing, distinguishing quality levels (e.g., Premium Pima Cotton, Basic Jersey Cotton, Luxurious Silk, Synthetic Satin, Heavyweight Denim)" },
              fabricQuality: { type: Type.STRING, description: "Highly detailed assessment of the fabric's perceived quality, texture, weight, and drape. Use descriptive terms like 'luxurious sheen', 'subtle texture', 'structured drape', or 'prone to wrinkling'." },
              overallAnalysis: { type: Type.STRING, description: "A short paragraph summarizing their features and general styling advice." },
              psychologicalProfile: { type: Type.STRING, description: "Psychological insights on how recommended styles will impact their mood, confidence, and how others perceive them (Enclothed Cognition)." },
              colorTheoryAnalysis: { type: Type.STRING, description: "Explanation of the color theory used (e.g., seasonal color analysis, complementary colors) and why this palette suits their skin tone." },
              recommendedColors: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    hex: { type: Type.STRING, description: "Hex color code, e.g., #FF0000" },
                    psychology: { type: Type.STRING, description: "The psychological impact and meaning of wearing this specific color." }
                  },
                  required: ["name", "hex", "psychology"]
                }
              },
              recommendedOutfits: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    type: { type: Type.STRING, description: "e.g., Dress, Casual Shirt, Blazer, Sweater, T-Shirt, Jacket" },
                    description: { type: Type.STRING },
                    colorHex: { type: Type.STRING },
                    searchQuery: { type: Type.STRING, description: "A search query to find this item online" },
                    fabricType: { type: Type.STRING, description: "e.g., Cotton, Silk, Denim, Linen" },
                    occasion: { type: Type.STRING, description: "e.g., Casual, Formal, Workwear, Evening" },
                    fabricQualityScore: { type: Type.NUMBER, description: "Score from 1-10 indicating fabric quality and durability" },
                    styleConsistencyScore: { type: Type.NUMBER, description: "Score from 1-10 indicating how well the outfit's styling aligns with the user's overall profile (body shape, color theory, and psychological recommendations)" },
                    occasionSuitabilityScore: { type: Type.NUMBER, description: "Score from 1-10 indicating how suitable the outfit is for the specified occasion" },
                    stylingAdvice: { 
                      type: Type.OBJECT, 
                      properties: {
                        general: { type: Type.STRING, description: "General styling advice" },
                        accessories: { type: Type.STRING, description: "Specific accessory suggestions (e.g., jewelry, bags, belts)" },
                        shoes: { type: Type.STRING, description: "Shoe pairings" },
                        layering: { type: Type.STRING, description: "Layering options (e.g., jackets, cardigans)" }
                      },
                      required: ["general", "accessories", "shoes", "layering"]
                    }
                  },
                  required: ["type", "description", "colorHex", "searchQuery", "fabricType", "occasion", "fabricQualityScore", "styleConsistencyScore", "occasionSuitabilityScore", "stylingAdvice"]
                }
              }
            },
            required: ["skinTone", "bodyShape", "bodySize", "estimatedDressSize", "faceShape", "detectedFabric", "fabricQuality", "overallAnalysis", "psychologicalProfile", "colorTheoryAnalysis", "recommendedColors", "recommendedOutfits"]
          }
        }
      });
      const data = JSON.parse(response.text);
      setAnalysis(data);
      setActiveTab('wardrobe');
      setSelectedOutfitIndex(0);
      setFeedbackState({});
      setOutfitImages({});
      setIsGeneratingImage({});
      setCompareSelection([]);
      setShowComparison(false);
      setTryOnImages({});
      setIsTryingOn({});
      
      // Add context to chat
      setChatHistory(prev => [
        ...prev,
        { role: 'model', parts: [{ text: `I've analyzed your look! You have a beautiful ${data.skinTone} skin tone, a ${data.bodyShape} body shape (${data.bodySize}, approx. size ${data.estimatedDressSize}), and an ${data.faceShape} face shape. I've added some personalized outfit recommendations to your Wardrobe tab. What would you like to discuss first?` }] }
      ]);
    } catch (error) {
      console.error(error);
      alert("Failed to analyze image. Please try again.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const reimagineFabric = async () => {
    if (!capturedImage) return;
    setIsReimagining(true);
    try {
      const base64Data = capturedImage.split(',')[1];
      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash-image',
        contents: {
          parts: [
            {
              inlineData: {
                data: base64Data,
                mimeType: 'image/jpeg'
              }
            },
            {
              text: `Change the fabric of the clothing the person is wearing to ${selectedTargetFabric}. Maintain the person's identity, pose, and the background exactly as they are. Only alter the texture and material appearance of the clothes.`
            }
          ]
        }
      });

      let base64 = '';
      for (const part of response.candidates?.[0]?.content?.parts || []) {
        if (part.inlineData) {
          base64 = part.inlineData.data;
          break;
        }
      }

      if (base64) {
        setReimaginedImage(`data:image/jpeg;base64,${base64}`);
      }
    } catch (error) {
      console.error("Failed to reimagine fabric:", error);
    } finally {
      setIsReimagining(false);
    }
  };

  const toggleCompareSelection = (index: number, e: React.MouseEvent) => {
    e.stopPropagation();
    setCompareSelection(prev => {
      if (prev.includes(index)) return prev.filter(i => i !== index);
      if (prev.length >= 3) {
        alert("You can compare up to 3 outfits at a time.");
        return prev;
      }
      return [...prev, index];
    });
  };

  const virtualTryOn = async (index: number, outfit: any) => {
    if (!capturedImage) {
      alert("Please analyze your look first to capture an image.");
      return;
    }
    setIsTryingOn(prev => ({ ...prev, [index]: true }));
    try {
      const base64Data = capturedImage.split(',')[1];
      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash-image',
        contents: {
          parts: [
            {
              inlineData: {
                data: base64Data,
                mimeType: 'image/jpeg'
              }
            },
            {
              text: `Change the clothing the person is wearing to the following outfit: A ${outfit.type} in ${outfit.colorHex} color, made of ${outfit.fabricType}. ${outfit.description}. Maintain the person's identity, face, body shape, pose, and the background exactly as they are. Only replace the clothing.`
            }
          ]
        }
      });

      let base64 = '';
      for (const part of response.candidates?.[0]?.content?.parts || []) {
        if (part.inlineData) {
          base64 = part.inlineData.data;
          break;
        }
      }

      if (base64) {
        setTryOnImages(prev => ({ ...prev, [index]: `data:image/jpeg;base64,${base64}` }));
      }
    } catch (error) {
      console.error("Failed to generate try-on image:", error);
      alert("Failed to generate try-on image. Please try again.");
    } finally {
      setIsTryingOn(prev => ({ ...prev, [index]: false }));
    }
  };

  const handleOutfitColorChange = (index: number, newColorHex: string) => {
    if (!analysis) return;
    const updatedOutfits = [...analysis.recommendedOutfits];
    updatedOutfits[index] = { ...updatedOutfits[index], colorHex: newColorHex };
    setAnalysis({ ...analysis, recommendedOutfits: updatedOutfits });
  };

  // Chat
  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim() || isChatting) return;

    const userText = chatInput.trim();
    setChatInput('');
    const newHistory = [...chatHistory, { role: 'user' as const, parts: [{ text: userText }] }];
    setChatHistory(newHistory);
    setIsChatting(true);

    try {
      const feedbackContext = Object.entries(feedbackState)
        .filter(([_, fb]) => fb.submitted)
        .map(([idx, fb]) => {
          const outfit = analysis?.recommendedOutfits[Number(idx)];
          return `User ${fb.liked ? 'liked' : 'disliked'} the ${outfit?.type} outfit. ${fb.comment ? `Reason: ${fb.comment}` : ''}`;
        }).join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents: newHistory,
        config: {
          systemInstruction: `You are an expert fashion stylist and fashion psychologist. Provide concise, helpful, and trendy advice based on the user's questions, incorporating principles of enclothed cognition and color psychology. ${analysis ? `The user has a ${analysis.skinTone} skin tone, ${analysis.bodyShape} body shape, and ${analysis.faceShape} face shape. Keep this in mind.` : ''}${feedbackContext ? `\nUser Preferences:\n${feedbackContext}` : ''}`
        }
      });
      setChatHistory([...newHistory, { role: 'model', parts: [{ text: response.text }] }]);
    } catch (error) {
      console.error(error);
      setChatHistory([...newHistory, { role: 'model', parts: [{ text: "Sorry, I'm having trouble connecting right now. Please try again." }] }]);
    } finally {
      setIsChatting(false);
    }
  };

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatHistory]);

  const handleSaveCustomOutfit = () => {
    if (!analysis || !customOutfit.top || !customOutfit.bottom) {
      alert("Please select at least a top and a bottom.");
      return;
    }
    
    const newOutfit = {
      type: 'Custom Outfit',
      description: `A custom combination featuring a ${customOutfit.top}, paired with ${customOutfit.bottom}${customOutfit.accessory ? ` and accessorized with a ${customOutfit.accessory}` : ''}.`,
      colorHex: customOutfit.colorHex,
      searchQuery: `${customOutfit.top} ${customOutfit.bottom} ${customOutfit.accessory}`,
      fabricType: 'Mixed',
      occasion: 'Custom',
      fabricQualityScore: 8,
      styleConsistencyScore: 9,
      occasionSuitabilityScore: 8,
      stylingAdvice: {
        general: 'A personalized combination built from your wardrobe staples.',
        accessories: customOutfit.accessory || 'Add your favorite everyday jewelry.',
        shoes: 'Pair with versatile shoes that match the occasion.',
        layering: customOutfit.top.includes('Jacket') || customOutfit.top.includes('Blazer') ? 'Ready to wear' : 'Add a light jacket if needed.'
      }
    };

    setAnalysis({
      ...analysis,
      recommendedOutfits: [newOutfit, ...analysis.recommendedOutfits]
    });
    
    setShowBuilder(false);
    setSelectedOutfitIndex(0);
    setCustomOutfit({ top: '', bottom: '', accessory: '', colorHex: '#ffffff' });
  };

  const handleDiscover = async () => {
    if (!wardrobeSearchQuery.trim() || !analysis) return;
    setIsDiscovering(true);
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-pro-preview',
        contents: `Find outfits inspired by this query or URL: ${wardrobeSearchQuery}. Use Google Search to find real products or inspiration matching this request. If the input is a URL, analyze the content of the URL to find similar or matching outfits. Return a list of recommended outfits.`,
        config: {
          tools: [{ googleSearch: {} }, { urlContext: {} }],
          toolConfig: { includeServerSideToolInvocations: true },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                type: { type: Type.STRING, description: "e.g., Dress, Casual Shirt, Blazer, Sweater, T-Shirt, Jacket" },
                description: { type: Type.STRING },
                colorHex: { type: Type.STRING },
                searchQuery: { type: Type.STRING, description: "A search query to find this item online" },
                fabricType: { type: Type.STRING, description: "e.g., Cotton, Silk, Denim, Linen" },
                occasion: { type: Type.STRING, description: "e.g., Casual, Formal, Workwear, Evening" },
                stylingAdvice: { 
                  type: Type.OBJECT, 
                  properties: {
                    general: { type: Type.STRING, description: "General styling advice" },
                    accessories: { type: Type.STRING, description: "Specific accessory suggestions (e.g., jewelry, bags, belts)" },
                    shoes: { type: Type.STRING, description: "Shoe pairings" },
                    layering: { type: Type.STRING, description: "Layering options (e.g., jackets, cardigans)" }
                  },
                  required: ["general", "accessories", "shoes", "layering"]
                }
              },
              required: ["type", "description", "colorHex", "searchQuery", "fabricType", "occasion", "stylingAdvice"]
            }
          }
        }
      });

      const data = JSON.parse(response.text);
      setAnalysis(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          recommendedOutfits: [...prev.recommendedOutfits, ...data]
        };
      });
      // Clear search query so user can see all outfits, or keep it so they see the new ones?
      // Let's keep it so they see the new ones filtered.
    } catch (error) {
      console.error(error);
    } finally {
      setIsDiscovering(false);
    }
  };

  // Render Outfit Overlay
  const renderOutfitOverlay = () => {
    if (!analysis || activeTab !== 'wardrobe') return null;
    const outfit = analysis.recommendedOutfits[selectedOutfitIndex];
    if (!outfit) return null;

    const imageUrl = outfitImages[selectedOutfitIndex];
    const isLoading = isGeneratingImage[selectedOutfitIndex];

    const xOffset = swipeDirection === 'left' ? 100 : swipeDirection === 'right' ? -100 : 0;

    return (
      <motion.div 
        initial={{ opacity: 0, scale: 0.9, x: xOffset }}
        animate={{ opacity: 1, scale: 1, x: 0 }}
        exit={{ opacity: 0, scale: 0.9, x: -xOffset }}
        transition={{ type: 'spring', stiffness: 300, damping: 25 }}
        key={selectedOutfitIndex}
        className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none"
      >
        <div className="relative w-64 h-80 flex items-center justify-center mt-32">
          {isLoading ? (
            <div className="w-full h-full bg-neutral-900/80 backdrop-blur-sm rounded-2xl border border-white/10 flex flex-col items-center justify-center shadow-2xl">
              <Loader2 className="w-8 h-8 animate-spin text-indigo-400 mb-4" />
              <p className="text-sm text-neutral-300 font-medium text-center px-4">Generating realistic<br/>outfit preview...</p>
            </div>
          ) : imageUrl ? (
            <img 
              src={imageUrl} 
              alt={outfit.type} 
              className="w-full h-full object-cover rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.5)] border border-white/20"
            />
          ) : (
            <svg viewBox="0 0 100 100" className="w-full h-full drop-shadow-2xl" style={{ filter: 'drop-shadow(0px 10px 20px rgba(0,0,0,0.5))' }}>
              <path 
                d="M 20 20 Q 50 10 80 20 L 95 40 L 85 50 L 75 40 L 75 90 L 25 90 L 25 40 L 15 50 L 5 40 Z" 
                fill={outfit.colorHex} 
                opacity="0.85"
                stroke="rgba(255,255,255,0.2)"
                strokeWidth="1"
              />
              <path d="M 35 20 Q 50 35 65 20" fill="transparent" stroke="rgba(0,0,0,0.2)" strokeWidth="2" />
            </svg>
          )}
          
          <div className="absolute -bottom-16 bg-black/70 backdrop-blur-md text-white p-4 rounded-xl text-center border border-white/10 w-80">
            <h3 className="font-bold text-lg">{outfit.type}</h3>
            <p className="text-sm text-gray-300 mt-1">{outfit.description}</p>
          </div>
        </div>
      </motion.div>
    );
  };

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-50 flex flex-col md:flex-row font-sans">
      {/* Left: Camera View */}
      <div className="relative flex-1 bg-black flex flex-col items-center justify-center overflow-hidden border-r border-neutral-800">
        <div className="relative w-full h-full max-w-3xl max-h-[800px] aspect-[3/4] md:aspect-auto">
          <Webcam
            ref={webcamRef}
            audio={false}
            mirrored={true}
            onUserMedia={onUserMedia}
            screenshotFormat="image/jpeg"
            className="w-full h-full object-cover"
          />

          {/* Overlays */}
          <AnimatePresence mode="wait">
            {renderOutfitOverlay()}
          </AnimatePresence>

          {/* Swipe Instructions */}
          {analysis && activeTab === 'wardrobe' && (
            <div className="absolute top-8 left-0 right-0 flex justify-center pointer-events-none">
              <div className="bg-black/50 backdrop-blur-md px-6 py-2 rounded-full border border-white/10 flex items-center gap-4 text-sm font-medium">
                <ChevronLeft className="w-4 h-4" />
                <span>Pinch to click, swipe to change outfit</span>
                <ChevronRight className="w-4 h-4" />
              </div>
            </div>
          )}

          {/* Analyze Button */}
          {!analysis && (
            <div className="absolute bottom-12 left-0 right-0 flex justify-center">
              <button
                onClick={analyzeBody}
                disabled={isAnalyzing}
                className="bg-white text-black px-8 py-4 rounded-full font-bold text-lg flex items-center gap-3 hover:bg-neutral-200 transition-colors disabled:opacity-50 shadow-[0_0_30px_rgba(255,255,255,0.3)]"
              >
                {isAnalyzing ? (
                  <><Loader2 className="w-6 h-6 animate-spin" /> Analyzing...</>
                ) : (
                  <><Sparkles className="w-6 h-6" /> Analyze My Look</>
                )}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Right: Control Panel */}
      <div className="w-full md:w-[400px] lg:w-[480px] bg-neutral-900 flex flex-col h-screen">
        {/* Header */}
        <div className="p-6 border-b border-neutral-800">
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Sparkles className="w-6 h-6 text-indigo-400" />
            AI Stylist
          </h1>
          <p className="text-neutral-400 text-sm mt-1">Your personal virtual mirror & wardrobe</p>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-neutral-800">
          <button
            onClick={() => setActiveTab('analysis')}
            className={cn("flex-1 py-4 text-sm font-medium flex items-center justify-center gap-2 transition-colors", activeTab === 'analysis' ? "text-white border-b-2 border-indigo-500 bg-neutral-800/50" : "text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800/30")}
          >
            <User className="w-4 h-4" /> Analysis
          </button>
          <button
            onClick={() => setActiveTab('wardrobe')}
            disabled={!analysis}
            className={cn("flex-1 py-4 text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-30", activeTab === 'wardrobe' ? "text-white border-b-2 border-indigo-500 bg-neutral-800/50" : "text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800/30")}
          >
            <Shirt className="w-4 h-4" /> Wardrobe
          </button>
          <button
            onClick={() => setActiveTab('chat')}
            className={cn("flex-1 py-4 text-sm font-medium flex items-center justify-center gap-2 transition-colors", activeTab === 'chat' ? "text-white border-b-2 border-indigo-500 bg-neutral-800/50" : "text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800/30")}
          >
            <MessageSquare className="w-4 h-4" /> Chat
          </button>
        </div>

        {/* Content Area */}
        <div className="flex-1 overflow-y-auto p-6">
          {activeTab === 'analysis' && (
            <div className="space-y-8">
              {!analysis ? (
                <div className="h-full flex flex-col items-center justify-center text-center text-neutral-500 space-y-4 py-20">
                  <Camera className="w-12 h-12 opacity-20" />
                  <p>Stand in front of the camera and click<br/>"Analyze My Look" to get started.</p>
                </div>
              ) : (
                <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="space-y-8">
                  <div>
                    <h2 className="text-lg font-semibold mb-4 text-indigo-400">Your Profile</h2>
                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
                      <div className="bg-neutral-800 p-4 rounded-2xl border border-neutral-700">
                        <div className="text-xs text-neutral-400 uppercase tracking-wider mb-1">Skin Tone</div>
                        <div className="font-medium">{analysis.skinTone}</div>
                      </div>
                      <div className="bg-neutral-800 p-4 rounded-2xl border border-neutral-700">
                        <div className="text-xs text-neutral-400 uppercase tracking-wider mb-1">Body Shape</div>
                        <div className="font-medium">{analysis.bodyShape}</div>
                      </div>
                      <div className="bg-neutral-800 p-4 rounded-2xl border border-neutral-700">
                        <div className="text-xs text-neutral-400 uppercase tracking-wider mb-1">Body Size</div>
                        <div className="font-medium">{analysis.bodySize}</div>
                      </div>
                      <div className="bg-neutral-800 p-4 rounded-2xl border border-neutral-700">
                        <div className="text-xs text-neutral-400 uppercase tracking-wider mb-1">Dress Size</div>
                        <div className="font-medium">{analysis.estimatedDressSize}</div>
                      </div>
                      <div className="bg-neutral-800 p-4 rounded-2xl border border-neutral-700">
                        <div className="text-xs text-neutral-400 uppercase tracking-wider mb-1">Face Shape</div>
                        <div className="font-medium">{analysis.faceShape}</div>
                      </div>
                      <div className="bg-neutral-800 p-4 rounded-2xl border border-neutral-700">
                        <div className="text-xs text-neutral-400 uppercase tracking-wider mb-1">Current Fabric</div>
                        <div className="font-medium">{analysis.detectedFabric || 'Unknown'}</div>
                      </div>
                    </div>
                  </div>

                  <div>
                    <h2 className="text-lg font-semibold mb-4 text-indigo-400">Stylist Notes</h2>
                    <p className="text-neutral-300 leading-relaxed bg-neutral-800/50 p-5 rounded-2xl border border-neutral-700/50">
                      {analysis.overallAnalysis}
                    </p>
                  </div>

                  <div>
                    <h2 className="text-lg font-semibold mb-4 text-indigo-400">Fabric Analysis</h2>
                    <p className="text-neutral-300 leading-relaxed bg-neutral-800/50 p-5 rounded-2xl border border-neutral-700/50">
                      {analysis.fabricQuality}
                    </p>
                  </div>

                  <div>
                    <h2 className="text-lg font-semibold mb-4 text-indigo-400">Style Psychology</h2>
                    <p className="text-neutral-300 leading-relaxed bg-neutral-800/50 p-5 rounded-2xl border border-neutral-700/50">
                      {analysis.psychologicalProfile}
                    </p>
                  </div>

                  <div>
                    <h2 className="text-lg font-semibold mb-4 text-indigo-400">Color Theory & Harmony</h2>
                    <p className="text-neutral-300 leading-relaxed bg-neutral-800/50 p-5 rounded-2xl border border-neutral-700/50">
                      {analysis.colorTheoryAnalysis}
                    </p>
                  </div>

                  <div>
                    <h2 className="text-lg font-semibold mb-4 text-indigo-400">Your Color Palette & Psychology</h2>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {analysis.recommendedColors.map((color, i) => (
                        <div key={i} className="bg-neutral-800/50 p-4 rounded-2xl border border-neutral-700/50 flex flex-col gap-3">
                          <div className="flex items-center gap-3">
                            <div 
                              className="w-10 h-10 rounded-full shadow-inner border border-white/10 shrink-0"
                              style={{ backgroundColor: color.hex }}
                            />
                            <span className="font-medium text-white">{color.name}</span>
                          </div>
                          <p className="text-sm text-neutral-400 leading-relaxed">
                            {color.psychology}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <h2 className="text-lg font-semibold mb-4 text-indigo-400">Fabric Re-imaginer</h2>
                    <div className="bg-neutral-800/50 p-5 rounded-2xl border border-neutral-700/50 space-y-4">
                      <p className="text-sm text-neutral-300">See how your current outfit would look in a different fabric.</p>
                      <div className="flex flex-wrap gap-2">
                        {['Silk', 'Denim', 'Leather', 'Velvet', 'Linen', 'Cotton'].map(fabric => (
                          <button
                            key={fabric}
                            onClick={() => setSelectedTargetFabric(fabric)}
                            className={cn(
                              "px-3 py-1.5 rounded-lg text-sm font-medium transition-colors border",
                              selectedTargetFabric === fabric 
                                ? "bg-indigo-500/20 border-indigo-500 text-indigo-300" 
                                : "bg-neutral-800 border-neutral-700 text-neutral-400 hover:bg-neutral-700"
                            )}
                          >
                            {fabric}
                          </button>
                        ))}
                      </div>
                      <button
                        onClick={reimagineFabric}
                        disabled={isReimagining || !capturedImage}
                        className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {isReimagining ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                        Re-imagine in {selectedTargetFabric}
                      </button>
                      
                      {reimaginedImage && (
                        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-4">
                          <img src={reimaginedImage} alt={`Reimagined in ${selectedTargetFabric}`} className="w-full rounded-xl border border-white/10 shadow-lg" />
                        </motion.div>
                      )}
                    </div>
                  </div>
                  
                  <button 
                    onClick={analyzeBody}
                    disabled={isAnalyzing}
                    className="w-full py-3 bg-neutral-800 hover:bg-neutral-700 text-white rounded-xl font-medium flex items-center justify-center gap-2 transition-colors border border-neutral-700"
                  >
                    {isAnalyzing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                    Re-analyze
                  </button>
                </motion.div>
              )}
            </div>
          )}

          {activeTab === 'wardrobe' && analysis && (
            <div className="space-y-6 relative h-full flex flex-col">
              <div className="flex justify-between items-center">
                <div>
                  <h2 className="text-lg font-semibold text-indigo-400">Virtual Wardrobe</h2>
                  <p className="text-sm text-neutral-400">Pinch to click, or swipe hand left/right to change outfits.</p>
                </div>
                <div className="flex gap-2">
                  <button 
                    onClick={() => handleSwipe('right')}
                    className="p-2 bg-neutral-800 hover:bg-neutral-700 rounded-full text-white transition-colors cursor-pointer"
                    title="Previous Outfit"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button 
                    onClick={() => handleSwipe('left')}
                    className="p-2 bg-neutral-800 hover:bg-neutral-700 rounded-full text-white transition-colors cursor-pointer"
                    title="Next Outfit"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </div>
              </div>
              
              <div className="relative flex gap-2">
                <div className="relative flex-1">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                    <Search className="h-4 w-4 text-neutral-500" />
                  </div>
                  <input
                    type="text"
                    placeholder="Search outfits or discover new ones..."
                    value={wardrobeSearchQuery}
                    onChange={(e) => setWardrobeSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleDiscover();
                    }}
                    className="w-full bg-neutral-800 border border-neutral-700 rounded-xl py-2.5 pl-10 pr-4 text-sm text-white placeholder-neutral-500 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-colors"
                  />
                </div>
                <button 
                  onClick={handleDiscover}
                  disabled={isDiscovering || !wardrobeSearchQuery.trim()}
                  className="px-4 bg-indigo-600 hover:bg-indigo-500 disabled:bg-neutral-700 disabled:text-neutral-500 text-white rounded-xl text-sm font-medium transition-colors flex items-center justify-center min-w-[100px]"
                >
                  {isDiscovering ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Discover'}
                </button>
              </div>
              
              <div className="flex gap-2">
                <button
                  onClick={() => setShowBuilder(true)}
                  className="w-full py-2.5 bg-neutral-800 hover:bg-neutral-700 text-white rounded-xl text-sm font-medium transition-colors flex items-center justify-center gap-2 border border-neutral-700"
                >
                  <Plus className="w-4 h-4" /> Build Your Own Outfit
                </button>
              </div>
              
              <div className="space-y-4 flex-1 pb-20">
                {filteredOutfits.length === 0 ? (
                  <div className="text-center py-8 text-neutral-500">
                    No outfits found matching your search.
                  </div>
                ) : (
                  filteredOutfits.map((outfit) => {
                    const originalIndex = analysis.recommendedOutfits.findIndex(o => o === outfit);
                    return (
                      <div 
                        key={originalIndex}
                        onClick={() => setSelectedOutfitIndex(originalIndex)}
                        className={cn(
                          "p-4 rounded-2xl border cursor-pointer transition-all",
                          selectedOutfitIndex === originalIndex 
                            ? "bg-indigo-500/10 border-indigo-500" 
                            : "bg-neutral-800 border-neutral-700 hover:border-neutral-500"
                        )}
                      >
                        <div className="flex items-start gap-4">
                          <div 
                            className="w-12 h-12 rounded-full shrink-0 border border-white/10"
                            style={{ backgroundColor: outfit.colorHex }}
                          />
                          <div className="flex-1">
                            <div className="flex justify-between items-start">
                              <h3 className="font-semibold text-white">{outfit.type}</h3>
                              <button 
                                onClick={(e) => toggleCompareSelection(originalIndex, e)}
                                className={cn("p-1.5 rounded-md border transition-colors flex items-center gap-1.5 text-xs font-medium", compareSelection.includes(originalIndex) ? "bg-indigo-500/20 border-indigo-500 text-indigo-400" : "bg-neutral-800 border-neutral-700 text-neutral-500 hover:text-neutral-300")}
                                title="Compare"
                              >
                                {compareSelection.includes(originalIndex) ? <CheckSquare className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
                                Compare
                              </button>
                            </div>
                            <p className="text-sm text-neutral-400 mt-1">{outfit.description}</p>
                            
                            <AnimatePresence>
                              {selectedOutfitIndex === originalIndex && (
                                <motion.div 
                                  initial={{ height: 0, opacity: 0 }}
                                  animate={{ height: 'auto', opacity: 1 }}
                                  exit={{ height: 0, opacity: 0 }}
                                  className="overflow-hidden"
                                >
                                  <div className="mt-4 pt-4 border-t border-neutral-700/50 space-y-4">
                                    <div className="mb-4" onClick={(e) => e.stopPropagation()}>
                                      <span className="text-xs text-neutral-500 uppercase tracking-wider font-semibold block mb-2">3D Model View</span>
                                      <ThreeDViewer colorHex={outfit.colorHex} type={outfit.type} fabricType={outfit.fabricType} />
                                    </div>
                                    
                                    <div className="mb-4" onClick={(e) => e.stopPropagation()}>
                                      <span className="text-xs text-neutral-500 uppercase tracking-wider font-semibold block mb-2">Customize Color</span>
                                      <div className="flex flex-col gap-3">
                                        <div className="flex items-center gap-3">
                                          <input 
                                            type="color" 
                                            value={outfit.colorHex} 
                                            onChange={(e) => handleOutfitColorChange(originalIndex, e.target.value)}
                                            className="w-10 h-10 rounded cursor-pointer bg-transparent border-0 p-0"
                                          />
                                          <span className="text-sm text-neutral-300 font-mono uppercase">{outfit.colorHex}</span>
                                        </div>
                                        <div className="flex gap-2">
                                          {analysis.recommendedColors.map((color, i) => (
                                            <button
                                              key={i}
                                              onClick={() => handleOutfitColorChange(originalIndex, color.hex)}
                                              className="w-8 h-8 rounded-full border border-white/20 transition-transform hover:scale-110"
                                              style={{ backgroundColor: color.hex }}
                                              title={color.name}
                                            />
                                          ))}
                                        </div>
                                      </div>
                                    </div>
                                    
                                    {/* Virtual Try-On Section */}
                                    <div className="mb-4" onClick={(e) => e.stopPropagation()}>
                                      <span className="text-xs text-neutral-500 uppercase tracking-wider font-semibold block mb-2">Virtual Try-On</span>
                                      {tryOnImages[originalIndex] ? (
                                        <div className="relative rounded-xl overflow-hidden border border-neutral-700">
                                          <img src={tryOnImages[originalIndex]} alt={`Try on ${outfit.type}`} className="w-full h-auto" />
                                          <button
                                            onClick={() => virtualTryOn(originalIndex, outfit)}
                                            disabled={isTryingOn[originalIndex]}
                                            className="absolute bottom-2 right-2 bg-neutral-900/80 backdrop-blur-sm text-white p-2 rounded-lg text-xs font-medium hover:bg-neutral-800 transition-colors flex items-center gap-1"
                                          >
                                            {isTryingOn[originalIndex] ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                                            Retake
                                          </button>
                                    </div>
                                  ) : (
                                    <button
                                      onClick={() => virtualTryOn(originalIndex, outfit)}
                                      disabled={isTryingOn[originalIndex]}
                                      className="w-full py-3 rounded-xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-400 font-medium flex items-center justify-center gap-2 hover:bg-indigo-500/20 transition-colors disabled:opacity-50"
                                    >
                                      {isTryingOn[originalIndex] ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                                      {isTryingOn[originalIndex] ? 'Generating Try-On...' : 'Virtual Try-On'}
                                    </button>
                                  )}
                                </div>

                                <div>
                                  <span className="text-xs text-neutral-500 uppercase tracking-wider font-semibold">Fabric</span>
                                  <p className="text-sm text-neutral-300 mt-0.5">{outfit.fabricType}</p>
                                </div>
                                <div>
                                  <span className="text-xs text-neutral-500 uppercase tracking-wider font-semibold">Occasion</span>
                                  <p className="text-sm text-neutral-300 mt-0.5">{outfit.occasion}</p>
                                </div>
                                <div>
                                  <span className="text-xs text-neutral-500 uppercase tracking-wider font-semibold">Styling & Accessories</span>
                                  <div className="mt-2 space-y-3">
                                    <p className="text-sm text-neutral-300">{outfit.stylingAdvice.general}</p>
                                    <div className="grid grid-cols-1 gap-2 mt-2">
                                      <div className="flex items-start gap-2 bg-neutral-800/50 p-2 rounded-lg border border-neutral-700/50">
                                        <Watch className="w-4 h-4 text-indigo-400 mt-0.5 shrink-0" />
                                        <div>
                                          <span className="text-xs font-medium text-neutral-400 block">Accessories</span>
                                          <p className="text-sm text-neutral-300">{outfit.stylingAdvice.accessories}</p>
                                        </div>
                                      </div>
                                      <div className="flex items-start gap-2 bg-neutral-800/50 p-2 rounded-lg border border-neutral-700/50">
                                        <Footprints className="w-4 h-4 text-indigo-400 mt-0.5 shrink-0" />
                                        <div>
                                          <span className="text-xs font-medium text-neutral-400 block">Shoes</span>
                                          <p className="text-sm text-neutral-300">{outfit.stylingAdvice.shoes}</p>
                                        </div>
                                      </div>
                                      <div className="flex items-start gap-2 bg-neutral-800/50 p-2 rounded-lg border border-neutral-700/50">
                                        <Layers className="w-4 h-4 text-indigo-400 mt-0.5 shrink-0" />
                                        <div>
                                          <span className="text-xs font-medium text-neutral-400 block">Layering</span>
                                          <p className="text-sm text-neutral-300">{outfit.stylingAdvice.layering}</p>
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                </div>

                                {/* Feedback Section */}
                                <div className="pt-3 mt-3 border-t border-neutral-700/50">
                                  <span className="text-xs text-neutral-500 uppercase tracking-wider font-semibold">Feedback</span>
                                  
                                  {feedbackState[originalIndex]?.submitted ? (
                                    <div className="flex items-center gap-2 mt-2 text-sm text-green-400">
                                      <CheckCircle2 className="w-4 h-4" />
                                      <span>Thanks for your feedback!</span>
                                    </div>
                                  ) : (
                                    <div className="mt-2 space-y-3">
                                      <div className="flex gap-2">
                                        <button 
                                          onClick={(e) => { e.stopPropagation(); handleFeedbackChange(originalIndex, 'liked', true); }}
                                          className={cn("flex-1 py-2 rounded-lg border flex items-center justify-center gap-2 transition-colors", feedbackState[originalIndex]?.liked === true ? "bg-green-500/20 border-green-500/50 text-green-400" : "bg-neutral-800 border-neutral-700 text-neutral-400 hover:bg-neutral-700")}
                                        >
                                          <ThumbsUp className="w-4 h-4" /> Like
                                        </button>
                                        <button 
                                          onClick={(e) => { e.stopPropagation(); handleFeedbackChange(originalIndex, 'liked', false); }}
                                          className={cn("flex-1 py-2 rounded-lg border flex items-center justify-center gap-2 transition-colors", feedbackState[originalIndex]?.liked === false ? "bg-red-500/20 border-red-500/50 text-red-400" : "bg-neutral-800 border-neutral-700 text-neutral-400 hover:bg-neutral-700")}
                                        >
                                          <ThumbsDown className="w-4 h-4" /> Dislike
                                        </button>
                                      </div>
                                      
                                      {feedbackState[originalIndex]?.liked !== undefined && (
                                        <div className="space-y-2" onClick={(e) => e.stopPropagation()}>
                                          <textarea 
                                            value={feedbackState[originalIndex]?.comment || ''}
                                            onChange={(e) => handleFeedbackChange(originalIndex, 'comment', e.target.value)}
                                            placeholder="Why did you like or dislike this? (Optional)"
                                            className="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-indigo-500 resize-none h-16 text-white"
                                          />
                                          <button 
                                            onClick={(e) => { e.stopPropagation(); submitFeedback(originalIndex); }}
                                            className="w-full py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm font-medium transition-colors"
                                          >
                                            Submit Feedback
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>

                        <a 
                          href={`https://www.google.com/search?q=${encodeURIComponent(outfit.searchQuery)}&tbm=shop`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300 mt-3 font-medium"
                          onClick={(e) => e.stopPropagation()}
                        >
                          Shop this look <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                  </div>
                );
              })
              )}
            </div>

            {compareSelection.length > 0 && (
                <div className="absolute bottom-0 left-0 right-0 pt-4 pb-2 bg-gradient-to-t from-neutral-900 via-neutral-900 to-transparent">
                  <button
                    onClick={() => compareSelection.length >= 2 ? setShowComparison(true) : null}
                    className={cn("w-full py-3 rounded-xl font-semibold shadow-lg flex items-center justify-center gap-2 transition-all", compareSelection.length >= 2 ? "bg-indigo-600 hover:bg-indigo-500 text-white" : "bg-neutral-800 text-neutral-400 cursor-not-allowed border border-neutral-700")}
                  >
                    <Columns className="w-5 h-5" />
                    {compareSelection.length >= 2 ? `Compare ${compareSelection.length} Outfits` : 'Select at least 2 to compare'}
                  </button>
                </div>
              )}
            </div>
          )}

          {activeTab === 'chat' && (
            <div className="flex flex-col h-full">
              <div className="flex-1 overflow-y-auto space-y-6 pb-4">
                {chatHistory.map((msg, i) => (
                  <div key={i} className={cn("flex", msg.role === 'user' ? "justify-end" : "justify-start")}>
                    <div className={cn(
                      "max-w-[85%] rounded-2xl px-5 py-3.5 text-sm leading-relaxed",
                      msg.role === 'user' 
                        ? "bg-indigo-600 text-white rounded-br-sm" 
                        : "bg-neutral-800 text-neutral-200 border border-neutral-700 rounded-bl-sm"
                    )}>
                      <div className="prose prose-invert prose-sm max-w-none">
                        <ReactMarkdown>
                          {msg.parts[0].text}
                        </ReactMarkdown>
                      </div>
                    </div>
                  </div>
                ))}
                {isChatting && (
                  <div className="flex justify-start">
                    <div className="bg-neutral-800 border border-neutral-700 rounded-2xl rounded-bl-sm px-5 py-4">
                      <Loader2 className="w-4 h-4 animate-spin text-neutral-400" />
                    </div>
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>
              
              <form onSubmit={handleSendMessage} className="mt-auto pt-4 border-t border-neutral-800 flex gap-2">
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Ask for styling advice..."
                  className="flex-1 bg-neutral-800 border border-neutral-700 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all"
                />
                <button
                  type="submit"
                  disabled={!chatInput.trim() || isChatting}
                  className="bg-indigo-600 hover:bg-indigo-500 disabled:bg-neutral-800 disabled:text-neutral-500 text-white p-3 rounded-xl transition-colors flex items-center justify-center"
                >
                  <Send className="w-5 h-5" />
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Comparison Modal */}
      <AnimatePresence>
        {showComparison && analysis && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-neutral-950/90 backdrop-blur-sm flex items-center justify-center p-4 md:p-8"
          >
            <motion.div 
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-neutral-900 border border-neutral-800 rounded-3xl shadow-2xl w-full max-w-6xl max-h-full flex flex-col overflow-hidden"
            >
              <div className="p-6 border-b border-neutral-800 flex justify-between items-center bg-neutral-900/50">
                <h2 className="text-2xl font-bold text-white flex items-center gap-3">
                  <Columns className="w-6 h-6 text-indigo-400" /> 
                  Comparing {compareSelection.length} Outfits
                </h2>
                <button onClick={() => setShowComparison(false)} className="p-2 bg-neutral-800 hover:bg-neutral-700 rounded-full text-white transition-colors">
                  <X className="w-6 h-6" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-6">
                <div className={cn("grid gap-6 h-full", compareSelection.length === 3 ? "grid-cols-1 lg:grid-cols-3" : "grid-cols-1 md:grid-cols-2")}>
                  {compareSelection.map(index => {
                    const outfit = analysis.recommendedOutfits[index];
                    return (
                      <div key={index} className="bg-neutral-950 rounded-2xl border border-neutral-800 p-5 flex flex-col gap-5">
                        <div className="flex items-center gap-4">
                          <div className="w-10 h-10 rounded-full border border-white/10 shadow-inner shrink-0" style={{ backgroundColor: outfit.colorHex }} />
                          <h3 className="text-lg font-semibold text-white">{outfit.type}</h3>
                        </div>
                        <div className="w-full aspect-square max-h-64 rounded-xl overflow-hidden border border-neutral-800/50">
                          <ThreeDViewer colorHex={outfit.colorHex} type={outfit.type} fabricType={outfit.fabricType} />
                        </div>
                        <div className="space-y-4 flex-1">
                          <div>
                            <span className="text-xs text-neutral-500 uppercase tracking-wider font-semibold">Fabric</span>
                            <p className="text-sm text-neutral-300 mt-1">{outfit.fabricType}</p>
                          </div>
                          <div>
                            <span className="text-xs text-neutral-500 uppercase tracking-wider font-semibold">Occasion</span>
                            <p className="text-sm text-neutral-300 mt-1">{outfit.occasion}</p>
                          </div>
                          <div className="space-y-3 pt-2 border-t border-neutral-800/50">
                            <ScoreBar label="Fabric Quality" score={outfit.fabricQualityScore} />
                            <ScoreBar label="Style Consistency" score={outfit.styleConsistencyScore} />
                            <ScoreBar label="Occasion Suitability" score={outfit.occasionSuitabilityScore} />
                          </div>
                          <div>
                            <span className="text-xs text-neutral-500 uppercase tracking-wider font-semibold">Styling</span>
                            <div className="mt-2 space-y-3">
                              <p className="text-sm text-neutral-300 leading-relaxed">{outfit.stylingAdvice.general}</p>
                              <div className="space-y-2">
                                <div className="flex items-start gap-2">
                                  <Watch className="w-4 h-4 text-indigo-400 mt-0.5 shrink-0" />
                                  <p className="text-sm text-neutral-300"><span className="font-medium text-neutral-400">Accessories:</span> {outfit.stylingAdvice.accessories}</p>
                                </div>
                                <div className="flex items-start gap-2">
                                  <Footprints className="w-4 h-4 text-indigo-400 mt-0.5 shrink-0" />
                                  <p className="text-sm text-neutral-300"><span className="font-medium text-neutral-400">Shoes:</span> {outfit.stylingAdvice.shoes}</p>
                                </div>
                                <div className="flex items-start gap-2">
                                  <Layers className="w-4 h-4 text-indigo-400 mt-0.5 shrink-0" />
                                  <p className="text-sm text-neutral-300"><span className="font-medium text-neutral-400">Layering:</span> {outfit.stylingAdvice.layering}</p>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}

        {showBuilder && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-neutral-950/90 backdrop-blur-sm flex items-center justify-center p-4 md:p-8"
          >
            <motion.div 
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-neutral-900 border border-neutral-800 rounded-3xl shadow-2xl w-full max-w-2xl max-h-full flex flex-col overflow-hidden"
            >
              <div className="p-6 border-b border-neutral-800 flex justify-between items-center bg-neutral-900/50">
                <h2 className="text-2xl font-bold text-white flex items-center gap-3">
                  <Plus className="w-6 h-6 text-indigo-400" /> 
                  Build Your Own Outfit
                </h2>
                <button onClick={() => setShowBuilder(false)} className="p-2 bg-neutral-800 hover:bg-neutral-700 rounded-full text-white transition-colors">
                  <X className="w-6 h-6" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-6 space-y-6">
                
                {/* Top Selection */}
                <div className="space-y-3">
                  <label className="text-sm font-medium text-neutral-300 flex items-center gap-2">
                    <Shirt className="w-4 h-4 text-indigo-400" /> Select a Top
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {WARDROBE_CATALOG.tops.map(top => (
                      <button
                        key={top}
                        onClick={() => setCustomOutfit(prev => ({ ...prev, top }))}
                        className={cn(
                          "p-3 text-sm rounded-xl border transition-all text-left",
                          customOutfit.top === top 
                            ? "bg-indigo-500/20 border-indigo-500 text-white" 
                            : "bg-neutral-800 border-neutral-700 text-neutral-400 hover:border-neutral-500"
                        )}
                      >
                        {top}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Bottom Selection */}
                <div className="space-y-3">
                  <label className="text-sm font-medium text-neutral-300 flex items-center gap-2">
                    <Layers className="w-4 h-4 text-indigo-400" /> Select a Bottom
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {WARDROBE_CATALOG.bottoms.map(bottom => (
                      <button
                        key={bottom}
                        onClick={() => setCustomOutfit(prev => ({ ...prev, bottom }))}
                        className={cn(
                          "p-3 text-sm rounded-xl border transition-all text-left",
                          customOutfit.bottom === bottom 
                            ? "bg-indigo-500/20 border-indigo-500 text-white" 
                            : "bg-neutral-800 border-neutral-700 text-neutral-400 hover:border-neutral-500"
                        )}
                      >
                        {bottom}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Accessory Selection */}
                <div className="space-y-3">
                  <label className="text-sm font-medium text-neutral-300 flex items-center gap-2">
                    <Watch className="w-4 h-4 text-indigo-400" /> Select an Accessory
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {WARDROBE_CATALOG.accessories.map(accessory => (
                      <button
                        key={accessory}
                        onClick={() => setCustomOutfit(prev => ({ ...prev, accessory }))}
                        className={cn(
                          "p-3 text-sm rounded-xl border transition-all text-left",
                          customOutfit.accessory === accessory 
                            ? "bg-indigo-500/20 border-indigo-500 text-white" 
                            : "bg-neutral-800 border-neutral-700 text-neutral-400 hover:border-neutral-500"
                        )}
                      >
                        {accessory}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Color Selection */}
                <div className="space-y-3">
                  <label className="text-sm font-medium text-neutral-300 flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-indigo-400" /> Overall Color Theme
                  </label>
                  <div className="flex flex-wrap gap-3">
                    {analysis?.recommendedColors.map((color, i) => (
                      <button
                        key={i}
                        onClick={() => setCustomOutfit(prev => ({ ...prev, colorHex: color.hex }))}
                        className={cn(
                          "w-10 h-10 rounded-full border-2 transition-all",
                          customOutfit.colorHex === color.hex ? "border-white scale-110 shadow-lg" : "border-transparent hover:scale-105"
                        )}
                        style={{ backgroundColor: color.hex }}
                        title={color.name}
                      />
                    ))}
                    <input 
                      type="color" 
                      value={customOutfit.colorHex}
                      onChange={(e) => setCustomOutfit(prev => ({ ...prev, colorHex: e.target.value }))}
                      className="w-10 h-10 rounded-full cursor-pointer border-0 p-0 overflow-hidden"
                      title="Custom Color"
                    />
                  </div>
                </div>

              </div>
              <div className="p-6 border-t border-neutral-800 bg-neutral-900/50 flex justify-end gap-3">
                <button 
                  onClick={() => setShowBuilder(false)}
                  className="px-6 py-2.5 rounded-xl font-medium text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors"
                >
                  Cancel
                </button>
                <button 
                  onClick={handleSaveCustomOutfit}
                  disabled={!customOutfit.top || !customOutfit.bottom}
                  className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:bg-neutral-800 disabled:text-neutral-500 text-white rounded-xl font-medium transition-colors"
                >
                  Save to Wardrobe
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Global Cursor Overlay */}
      {cursorPos && (
        <div
          className="fixed z-[9999] pointer-events-none rounded-full border-2 border-white shadow-[0_0_10px_rgba(255,255,255,0.5)] transition-all duration-75"
          style={{
            left: cursorPos.x,
            top: cursorPos.y,
            width: isPinching ? '20px' : '30px',
            height: isPinching ? '20px' : '30px',
            transform: 'translate(-50%, -50%)',
            backgroundColor: isPinching ? 'rgba(255, 255, 255, 0.8)' : 'rgba(255, 255, 255, 0.2)',
          }}
        />
      )}
    </div>
  );
}
