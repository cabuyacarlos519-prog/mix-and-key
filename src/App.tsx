import {useEffect,useMemo,useRef,useState} from 'react';
import {
  Upload,Play,Pause,Download,Trash2,Library,Save,Share2,
  Disc3,FolderOpen,ArrowUpDown
} from 'lucide-react';
import JSZip from 'jszip';
import {analyze} from './analyze';
import {allTracks,saveTrack,removeTrack,Track,Cue} from './db';

const colors=[
  '#ef4444','#f97316','#eab308','#22c55e',
  '#06b6d4','#3b82f6','#a855f7','#ec4899'
];

const cueLabels=[
  'A - Inicio',
  'B - Cambio 1',
  'C - Cambio 2',
  'D - Subida',
  'E - Punto fuerte',
  'F - Cambio 3',
  'G - Outro',
  'H - Final'
];

const fmt=(s:number)=>
  `${Math.floor(s/60)}:${(s%60).toFixed(1).padStart(4,'0')}`;

const audioExtensions=[
  'mp3','wav','m4a','flac','ogg','aiff','aif','aac','webm'
];

function extension(filename:string){
  return (filename.split('.').pop()||'wav').toLowerCase();
}

function safeName(value:string){
  return value.replace(/[\/:*?"<>|]/g,'_').trim();
}

async function createCues(bytes:ArrayBuffer,duration:number):Promise<Cue[]>{
  const fallback=()=>Array.from({length:8},(_,i)=>({
    label:cueLabels[i],
    time:Math.max(0,Math.min(Math.max(0,duration-0.1),i*duration/8)),
    color:colors[i]
  }));

  let context:AudioContext|null=null;

  try{
    context=new AudioContext();

    const audioBuffer=await context.decodeAudioData(bytes.slice(0));
    const channel=audioBuffer.getChannelData(0);
    const sampleRate=audioBuffer.sampleRate;
    const windowSize=Math.max(1,Math.floor(sampleRate*0.1));
    const energy:number[]=[];

    for(let start=0;start<channel.length;start+=windowSize){
      let sum=0;
      const end=Math.min(start+windowSize,channel.length);

      for(let j=start;j<end;j++){
        sum+=channel[j]*channel[j];
      }

      energy.push(Math.sqrt(sum/Math.max(1,end-start)));
    }

    if(energy.length<8)return fallback();

    const cues:Cue[]=[];

    for(let i=0;i<8;i++){
      if(i===0){
        cues.push({
          label:cueLabels[i],
          time:0,
          color:colors[i]
        });
        continue;
      }

      const target=(i/8)*duration;
      const range=Math.max(2,Math.floor(energy.length/16));
      const center=Math.floor(target*sampleRate/windowSize);
      const start=Math.max(1,center-range);
      const end=Math.min(energy.length-1,center+range);

      let bestIndex=Math.max(1,Math.min(center,energy.length-1));
      let bestScore=-Infinity;

      for(let j=start;j<=end;j++){
        const previous=energy[j-1];
        const current=energy[j];
        const next=energy[Math.min(j+1,energy.length-1)];

        const increase=current-previous;
        const strength=(current+next)/2;
        const score=increase*0.7+strength*0.3;

        if(score>bestScore){
          bestScore=score;
          bestIndex=j;
        }
      }

      cues.push({
        label:cueLabels[i],
        time:Math.max(0,Math.min(
          Math.max(0,duration-0.1),
          bestIndex*windowSize/sampleRate
        )),
        color:colors[i]
      });
    }

    return cues;
  }catch(error){
    console.error('Error detectando Hot Cues:',error);
    return fallback();
  }finally{
    if(context)await context.close().catch(()=>{});
  }
}

function makeTrackName(t:Track){
  const ext=extension(t.name);
  const base=safeName(t.name.replace(/\.[^.]+$/,''));
  return `${Math.round(t.bpm)} - ${t.camelot} - ${base}.${ext}`;
}

function Waveform({
  bytes,
  progress,
  duration,
  cues,
  onCueClick,
  onCueMove
}:{
  bytes:ArrayBuffer;
  progress:number;
  duration:number;
  cues:Cue[];
  onCueClick:(cue:Cue)=>void;
  onCueMove:(index:number,time:number)=>void;
}){
  const canvasRef=useRef<HTMLCanvasElement>(null);
  const containerRef=useRef<HTMLDivElement>(null);
  const draggingCue=useRef<number|null>(null);
  const dragStartX=useRef(0);
  const didDrag=useRef(false);
  const [peaks,setPeaks]=useState<number[]>([]);

  useEffect(()=>{
    let cancelled=false;
    let context:AudioContext|null=null;

    async function decode(){
      try{
        context=new AudioContext();
        const buffer=await context.decodeAudioData(bytes.slice(0));
        if(cancelled)return;

        const channel=buffer.getChannelData(0);
        const bars=180;
        const samplesPerBar=Math.max(1,Math.floor(channel.length/bars));
        const values:number[]=[];

        for(let i=0;i<bars;i++){
          let peak=0;
          const start=i*samplesPerBar;
          const end=Math.min(start+samplesPerBar,channel.length);

          for(let j=start;j<end;j++){
            peak=Math.max(peak,Math.abs(channel[j]));
          }

          values.push(peak);
        }

        if(!cancelled)setPeaks(values);
      }catch(error){
        console.error('Error generando onda:',error);
      }finally{
        if(context)await context.close().catch(()=>{});
      }
    }

    decode();
    return()=>{cancelled=true;};
  },[bytes]);

  useEffect(()=>{
    const canvas=canvasRef.current;
    if(!canvas||!peaks.length)return;

    const ctx=canvas.getContext('2d');
    if(!ctx)return;

    const width=canvas.width;
    const height=canvas.height;
    const center=height/2;
    const gap=2;
    const barWidth=width/peaks.length-gap;
    const played=Math.max(0,Math.min(1,progress));

    ctx.clearRect(0,0,width,height);

    peaks.forEach((peak,i)=>{
      const barHeight=Math.max(4,Math.max(0.06,peak)*height*0.85);
      ctx.fillStyle=i/peaks.length<=played?'#22c55e':'#64748b';
      ctx.fillRect(i*(barWidth+gap),center-barHeight/2,barWidth,barHeight);
    });
  },[peaks,progress]);

  function moveCue(e:React.PointerEvent<HTMLButtonElement>,index:number){
    if(draggingCue.current!==index||!containerRef.current||duration<=0)return;

    const rect=containerRef.current.getBoundingClientRect();
    const position=Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width));
    const nextTime=position*duration;

    if(Math.abs(e.clientX-dragStartX.current)>3){
      didDrag.current=true;
    }

    if(didDrag.current){
      onCueMove(index,Math.min(duration-0.1,Math.max(0,nextTime)));
    }
  }

  return(
    <div
      ref={containerRef}
      style={{
        width:'100%',
        background:'#111827',
        borderRadius:'10px',
        padding:'8px',
        boxSizing:'border-box',
        marginBottom:'12px',
        position:'relative',
        touchAction:'pan-y'
      }}
    >
      <canvas
        ref={canvasRef}
        width={1000}
        height={100}
        style={{
          width:'100%',
          height:'75px',
          display:'block'
        }}
      />

      {cues.map((cue,index)=>{
        const position=duration>0
          ?Math.max(0,Math.min(100,cue.time/duration*100))
          :0;

        return(
          <div
            key={index}
            style={{
              position:'absolute',
              left:`calc(8px + (100% - 16px) * ${position/100})`,
              top:'8px',
              bottom:'8px',
              width:'2px',
              transform:'translateX(-50%)',
              background:cue.color,
              pointerEvents:'none',
              opacity:0.9
            }}
          >
            <button
              type="button"
              title={`${cue.label} · ${fmt(cue.time)} · Arrastra para mover`}
              onPointerDown={e=>{
                e.preventDefault();
                e.stopPropagation();
                draggingCue.current=index;
                dragStartX.current=e.clientX;
                didDrag.current=false;
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={e=>moveCue(e,index)}
              onPointerUp={e=>{
                if(draggingCue.current===index){
                  draggingCue.current=null;
                  if(e.currentTarget.hasPointerCapture(e.pointerId)){
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                }
              }}
              onPointerCancel={()=>{
                draggingCue.current=null;
              }}
              onClick={e=>{
                e.stopPropagation();
                if(!didDrag.current){
                  onCueClick(cue);
                }
              }}
              style={{
                position:'absolute',
                top:'50%',
                left:'50%',
                transform:'translate(-50%,-50%)',
                width:'25px',
                height:'25px',
                minWidth:'25px',
                padding:0,
                borderRadius:'50%',
                border:'2px solid white',
                background:cue.color,
                color:'#fff',
                fontSize:'11px',
                fontWeight:900,
                display:'flex',
                alignItems:'center',
                justifyContent:'center',
                cursor:'grab',
                touchAction:'none',
                boxShadow:'0 1px 5px #000'
              }}
            >
              {String.fromCharCode(65+index)}
            </button>
          </div>
        );
      })}
    </div>
  );
}

export default function App(){
  const [tab,setTab]=useState<'scan'|'lib'>('scan');
  const [track,setTrack]=useState<Track|null>(null);
  const [tracks,setTracks]=useState<Track[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [playing,setPlaying]=useState(false);
  const [time,setTime]=useState(0);
  const [saved,setSaved]=useState(false);

  const [batchResults,setBatchResults]=useState<Track[]>([]);
  const [batchErrors,setBatchErrors]=useState<string[]>([]);
  const [batchDone,setBatchDone]=useState(0);
  const [batchTotal,setBatchTotal]=useState(0);
  const [sortAsc,setSortAsc]=useState(true);
  const [zipBusy,setZipBusy]=useState(false);

  const audio=useRef<HTMLAudioElement>(null);
  const url=useRef('');
  const folderInput=useRef<HTMLInputElement>(null);

  async function refreshLibrary(){
    const list=await allTracks();
    setTracks(list);
    return list;
  }

  useEffect(()=>{
    refreshLibrary().catch(e=>{
      console.error(e);
      setError('No se pudo abrir la biblioteca del navegador.');
    });
  },[]);

  useEffect(()=>{
    const a=audio.current;
    if(!a)return;
    const tick=()=>setTime(a.currentTime);
    a.addEventListener('timeupdate',tick);
    return()=>a.removeEventListener('timeupdate',tick);
  },[track]);

  const name=useMemo(
    ()=>track?makeTrackName(track).replace(/\.[^.]+$/,''):'',
    [track]
  );

  const sortedBatch=useMemo(
    ()=>[...batchResults].sort((a,b)=>sortAsc?a.bpm-b.bpm:b.bpm-a.bpm),
    [batchResults,sortAsc]
  );

  async function load(file:File){
    setBusy(true);
    setError('');

    try{
      const result=await analyze(file);
      const bytes=await file.arrayBuffer();
      const cues=await createCues(bytes,result.duration);

      const t:Track={
        id:crypto.randomUUID(),
        name:file.name,
        bpm:result.bpm,
        key:result.key,
        camelot:result.camelot,
        duration:result.duration,
        confidence:result.confidence,
        cues,
        bytes,
        mime:file.type||'application/octet-stream',
        date:Date.now()
      };

      setTrack(t);
      setSaved(false);
      setTime(0);
      setPlaying(false);

      if(url.current)URL.revokeObjectURL(url.current);
      url.current=URL.createObjectURL(new Blob([bytes],{type:t.mime}));
    }catch(e){
      console.error(e);
      setError('No pude leer ese archivo. Prueba con otro formato compatible.');
    }finally{
      setBusy(false);
    }
  }

  async function analyzeFolder(files:File[]){
    const valid=files.filter(file=>
      file.type.startsWith('audio/')||audioExtensions.includes(extension(file.name))
    );

    if(!valid.length){
      setError('No encontré canciones compatibles en esa carpeta.');
      return;
    }

    setBusy(true);
    setError('');
    setBatchResults([]);
    setBatchErrors([]);
    setBatchDone(0);
    setBatchTotal(valid.length);

    const results:Track[]=[];
    const errors:string[]=[];

    for(let i=0;i<valid.length;i++){
      const file=valid[i];

      try{
        const result=await analyze(file);
        const bytes=await file.arrayBuffer();
        const cues=await createCues(bytes,result.duration);

        const t:Track={
          id:crypto.randomUUID(),
          name:file.name,
          bpm:result.bpm,
          key:result.key,
          camelot:result.camelot,
          duration:result.duration,
          confidence:result.confidence,
          cues,
          bytes,
          mime:file.type||'application/octet-stream',
          date:Date.now()
        };

        results.push(t);
        setBatchResults([...results]);
      }catch(e){
        console.error('Error analizando:',file.name,e);
        errors.push(file.name);
        setBatchErrors([...errors]);
      }

      setBatchDone(i+1);
    }

    setBusy(false);
    if(!results.length)setError('No se pudo analizar ninguna canción de esa carpeta.');
  }

  function chooseFolder(){
    if(!folderInput.current)return;
    folderInput.current.setAttribute('webkitdirectory','');
    folderInput.current.setAttribute('directory','');
    folderInput.current.click();
  }

  async function save(){
    if(!track)return;

    try{
      await saveTrack(track);
      const list=await refreshLibrary();

      if(list.some(t=>t.id===track.id)){
        setSaved(true);
        setError('');
      }else{
        throw new Error('La canción no aparece en la biblioteca después de guardarla.');
      }
    }catch(e){
      console.error('Error guardando canción:',e);
      setError(e instanceof Error?e.message:'No se pudo guardar la canción.');
    }
  }

  async function download(){
    if(!track)return;

    try{
      const ext=extension(track.name);
      const mime:Record<string,string>={
        wav:'audio/wav',mp3:'audio/mpeg',m4a:'audio/mp4',
        aac:'audio/aac',ogg:'audio/ogg',flac:'audio/flac',
        webm:'audio/webm',aiff:'audio/aiff'
      };

      const blob=new Blob([track.bytes],{type:mime[ext]||track.mime});
      const downloadUrl=URL.createObjectURL(blob);
      const link=document.createElement('a');

      link.href=downloadUrl;
      link.download=makeTrackName(track);
      link.style.display='none';

      document.body.appendChild(link);
      link.click();
      link.remove();

      setTimeout(()=>URL.revokeObjectURL(downloadUrl),60000);
    }catch(e){
      console.error('Error descargando canción:',e);
      setError('No se pudo descargar la canción individual.');
    }
  }

  async function downloadZip(){
    if(!batchResults.length)return;

    setZipBusy(true);
    setError('');

    try{
      const zip=new JSZip();
      const usedNames=new Set<string>();

      for(const t of batchResults){
        const filename=makeTrackName(t);
        let finalName=filename;
        let counter=2;

        while(usedNames.has(finalName.toLowerCase())){
          const ext=extension(filename);
          const base=filename.slice(0,-ext.length-1);
          finalName=`${base} (${counter}).${ext}`;
          counter++;
        }

        usedNames.add(finalName.toLowerCase());
        zip.file(finalName,new Uint8Array(t.bytes),{
          binary:true,compression:'STORE'
        });
      }

      const blob=await zip.generateAsync({
        type:'blob',compression:'STORE',streamFiles:true
      });

      const u=URL.createObjectURL(blob);
      const a=document.createElement('a');
      a.href=u;
      a.download='Mix-and-Key-Canciones-Analizadas.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();

      setTimeout(()=>URL.revokeObjectURL(u),60000);
    }catch(e){
      console.error('Error creando ZIP:',e);
      setError('No se pudo crear el ZIP: '+(e instanceof Error?e.message:String(e)));
    }finally{
      setZipBusy(false);
    }
  }

  async function selectSaved(t:Track){
    setTrack(t);
    setSaved(true);
    setTime(0);
    setPlaying(false);

    if(url.current)URL.revokeObjectURL(url.current);
    url.current=URL.createObjectURL(new Blob([t.bytes],{type:t.mime}));
    setTab('scan');
  }

  async function deleteSaved(id:string){
    try{
      await removeTrack(id);
      await refreshLibrary();
      if(track?.id===id){
        setTrack(null);
        setSaved(false);
      }
    }catch(e){
      console.error(e);
      setError('No se pudo eliminar la canción.');
    }
  }

  function togglePlay(){
    const a=audio.current;
    if(!a)return;

    if(a.paused){
      a.play().then(()=>setPlaying(true)).catch(e=>{
        console.error(e);
        setError('No se pudo reproducir el audio.');
      });
    }else{
      a.pause();
      setPlaying(false);
    }
  }

  function playCue(c:Cue){
    if(!audio.current)return;

    audio.current.currentTime=c.time;
    audio.current.play().then(()=>setPlaying(true)).catch(e=>{
      console.error(e);
      setError('No se pudo reproducir el Hot Cue.');
    });
  }

  function moveCue(index:number,nextTime:number){
    if(!track)return;

    const updatedCues=track.cues.map((cue,i)=>
      i===index?{...cue,time:nextTime}:cue
    );

    setTrack({
      ...track,
      cues:updatedCues
    });

    setSaved(false);
  }

  return(
    <main className="app">
      <header>
        <div className="brand">
          <Disc3/>
          <div>
            <h1>Mix & Key</h1>
            <p>Escanea tu música</p>
          </div>
        </div>

        <nav>
          <button className={tab==='scan'?'active':''} onClick={()=>setTab('scan')}>
            Escanear
          </button>
          <button className={tab==='lib'?'active':''} onClick={()=>setTab('lib')}>
            Biblioteca ({tracks.length})
          </button>
        </nav>
      </header>

      {error&&(
        <div className="error">
          {error}
          <button onClick={()=>setError('')}>×</button>
        </div>
      )}

      {tab==='scan'?(
        <section className="panel">
          <div className="batchBox">
            <div>
              <h2><FolderOpen size={21}/> Analizar carpeta completa</h2>
              <p>Analiza varias canciones y organiza tu música automáticamente.</p>
            </div>

            <input
              ref={folderInput}
              type="file"
              multiple
              accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg,.aiff,.aif,.aac,.webm"
              style={{display:'none'}}
              onChange={e=>{
                const files=Array.from(e.target.files||[]);
                if(files.length)analyzeFolder(files);
                e.target.value='';
              }}
            />

            <button className="upload" onClick={chooseFolder} disabled={busy}>
              <FolderOpen size={19}/>
              {busy?'Analizando carpeta…':'Seleccionar carpeta'}
            </button>

            {busy&&batchTotal>0&&(
              <div className="batchProgress">
                <p>Analizando {batchDone} de {batchTotal} canciones</p>
                <div className="progress">
                  <i style={{width:`${batchTotal?batchDone/batchTotal*100:0}%`}}/>
                </div>
              </div>
            )}
          </div>

          {batchResults.length>0&&(
            <div className="batchResults">
              <div className="batchHeader">
                <div>
                  <h2>Resultados de carpeta</h2>
                  <p>{batchResults.length} canciones analizadas correctamente</p>
                </div>

                <button onClick={()=>setSortAsc(!sortAsc)} className="sortButton">
                  <ArrowUpDown size={17}/> BPM {sortAsc?'↑':'↓'}
                </button>
              </div>

              <div className="batchTable">
                <div className="batchTableHead">
                  <span>BPM</span><span>TONALIDAD</span>
                  <span>CAMELOT</span><span>CANCIÓN</span>
                </div>

                {sortedBatch.map(t=>(
  <div className="batchTableRow" key={t.id}>
    <strong>{t.bpm.toFixed(2)}</strong>
    <span>{t.key}</span>
    <strong>{t.camelot}</strong>
    <span title={t.name}>{t.name}</span>
  </div>
))}
</div>

<button className="zipButton" onClick={downloadZip} disabled={zipBusy}>
  <Download size={19}/>
  {zipBusy?'Creando ZIP…':'Descargar todas en ZIP'}
</button>

{batchErrors.length>0&&(
  <div className="batchWarnings">
    <b>No se pudieron analizar {batchErrors.length} archivos:</b>
    {batchErrors.map((file,i)=><p key={i}>{file}</p>)}
  </div>
)}
</div>
)}

{!track?(
  <div className="empty">
    <div className="vinyl"><Disc3 size={78}/></div>
    <h2>{busy?'Analizando canciones…':'Descubre el BPM y la tonalidad'}</h2>
    <p>
      {busy?'Procesando el audio en este dispositivo':
      'Sube una canción para conocer su tempo y su clave Camelot'}
    </p>

    {busy?(
      <div className="progress"><i/></div>
    ):(
      <label className="upload">
        <Upload/> Subir canción
        <input
          type="file"
          accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg,.aiff,.webm"
          onChange={e=>e.target.files?.[0]&&load(e.target.files[0])}
        />
      </label>
    )}
  </div>
):(
  <>
    <div className="resultHead">
      <span className="tag">ANÁLISIS COMPLETADO</span>
      <h2>{track.name}</h2>
    </div>

    <div className="metrics">
      <article><small>BPM</small><strong>{track.bpm.toFixed(2)}</strong></article>
      <article><small>TONALIDAD</small><strong>{track.key}</strong></article>
    </div>

    <div className="camelot">
      <small>CAMELOT</small>
      <b>{track.camelot}</b>
      <p>Confianza estimada: {track.confidence}%</p>
    </div>

    <div className="player">
      <audio ref={audio} src={url.current} onEnded={()=>setPlaying(false)}/>

      <Waveform
        bytes={track.bytes}
        progress={track.duration>0?time/track.duration:0}
        duration={track.duration}
        cues={track.cues}
        onCueClick={playCue}
        onCueMove={moveCue}
      />

      <button onClick={togglePlay}>
        {playing?<Pause/>:<Play/>}
      </button>

      <span>{fmt(time)} / {fmt(track.duration)}</span>

      <input
        type="range"
        min="0"
        max={track.duration}
        value={time}
        onChange={e=>{
          if(audio.current)audio.current.currentTime=Number(e.target.value);
        }}
      />
    </div>

    <div className="cues">
      <b>8 Hot Cues automáticos</b>
      <div>
        {track.cues.map((c,i)=>(
          <button
            key={i}
            style={{background:c.color}}
            title={`${c.label} · ${fmt(c.time)}`}
            onClick={()=>playCue(c)}
          >
            {String.fromCharCode(65+i)}
          </button>
        ))}
      </div>
      <small>
        Toca A–H para saltar al punto. También puedes arrastrar los marcadores de la onda.
      </small>
      <div style={{
        display:'grid',
        gridTemplateColumns:'repeat(2,minmax(0,1fr))',
        gap:'6px',
        marginTop:'10px'
      }}>
        {track.cues.map((c,i)=>(
          <small key={i} style={{
            color:c.color,
            background:'#111827',
            padding:'6px',
            borderRadius:'6px'
          }}>
            {String.fromCharCode(65+i)} · {fmt(c.time)}
          </small>
        ))}
      </div>
    </div>

    <div className="actions">
      <button onClick={save} disabled={saved}>
        <Save size={18}/>
        {saved?'Guardada ✓':'Guardar canción'}
      </button>

      <button onClick={download}>
        <Share2 size={18}/> Guardar / descargar
      </button>

      <button className="ghost" onClick={()=>{
        setTrack(null);
        setPlaying(false);
        setSaved(false);
        setTime(0);
        if(audio.current)audio.current.pause();
      }}>
        Nueva canción
      </button>
    </div>
  </>
)}
</section>
):(
  <section className="panel library">
    <h2><Library/> Biblioteca musical</h2>

    {tracks.length===0?(
      <p className="muted">
        Todavía no tienes canciones guardadas. Analiza una canción para comenzar.
      </p>
    ):(
      tracks.map(t=>(
        <div className="trackrow" key={t.id}>
          <button className="trackinfo" onClick={()=>selectSaved(t)}>
            <b>{t.name}</b>
            <span>{t.bpm.toFixed(2)} BPM · {t.key} · <strong>{t.camelot}</strong></span>
          </button>

          <button
            className="deleteButton"
            title="Eliminar canción"
            onClick={()=>deleteSaved(t.id)}
          >
            <Trash2 size={18}/>
          </button>
        </div>
      ))
    )}
  </section>
)}
</main>
);
}
