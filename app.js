import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {
  getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  onAuthStateChanged, signOut, updateProfile
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  getFirestore, doc, getDoc, collection, onSnapshot, runTransaction,
  serverTimestamp, setDoc, deleteDoc
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBGIDGt26UWVvLgtC18zoUfuRI2DM3Ai4E",
  authDomain: "manhunt-game-7482a.firebaseapp.com",
  projectId: "manhunt-game-7482a",
  storageBucket: "manhunt-game-7482a.firebasestorage.app",
  messagingSenderId: "460233149697",
  appId: "1:460233149697:web:5238edf34db6e68ae1df00",
  measurementId: "G-HX10F3RGC8"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const $ = (id) => document.getElementById(id);
const views = ['loginView','homeView','lobbyView','gameView'];
function show(id){views.forEach(v=>$(v).classList.toggle('hidden',v!==id));window.scrollTo(0,0)}
function toast(msg){const t=$('toast');t.textContent=msg;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2800)}
let playerName='Player', currentRoomId=null, roomCode='', memberUnsub=null, tick=null, phase='wait', seconds=60, elapsed=0, hints=0;
let authMode='login';

function setAuthMode(mode){
  authMode=mode;
  $('authSubmit').innerHTML=mode==='register'?'Buat akun MANHUNT <span>→</span>':'Masuk ke permainan <span>→</span>';
  $('authHint').innerHTML=mode==='register'
    ?'Sudah punya akun? <button id="authToggle" class="text-btn" type="button">Masuk di sini</button>'
    :'Belum punya akun? <button id="authToggle" class="text-btn" type="button">Daftar di sini</button>';
  $('password').autocomplete=mode==='register'?'new-password':'current-password';
  $('authToggle').onclick=()=>setAuthMode(mode==='register'?'login':'register');
}
setAuthMode('login');

$('loginForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const name=$('username').value.trim(), email=$('email').value.trim(), password=$('password').value;
  const submit=$('authSubmit'); submit.disabled=true;
  try{
    if(authMode==='register'){
      const credential=await createUserWithEmailAndPassword(auth,email,password);
      if(name) await updateProfile(credential.user,{displayName:name});
      toast('Akun MANHUNT berhasil dibuat!');
    }else{
      await signInWithEmailAndPassword(auth,email,password);
      toast('Berhasil masuk ke MANHUNT!');
    }
  }catch(err){
    const messages={
      'auth/email-already-in-use':'Email ini sudah terdaftar. Coba masuk.',
      'auth/invalid-email':'Format email belum benar.',
      'auth/weak-password':'Password minimal 6 karakter.',
      'auth/invalid-credential':'Email atau password salah.',
      'auth/user-not-found':'Akun tidak ditemukan. Silakan daftar.',
      'auth/network-request-failed':'Koneksi internet bermasalah. Coba lagi.'
    };
    toast(messages[err.code]||('Gagal: '+err.message));
  }finally{submit.disabled=false}
});

onAuthStateChanged(auth,user=>{
  if(user){
    playerName=user.displayName||user.email?.split('@')[0]||'Player';
    $('welcomeName').textContent=playerName;
    $('username').value=playerName;
    show('homeView');
  }else{
    cleanupRoomListener();
    currentRoomId=null;
    stopClock();
    show('loginView');
  }
});

function cleanupRoomListener(){if(memberUnsub){memberUnsub();memberUnsub=null}}
async function leaveRoom(silent=false){
  cleanupRoomListener();
  const oldRoom=currentRoomId, uid=auth.currentUser?.uid;
  currentRoomId=null; roomCode='';
  if(oldRoom&&uid){
    try{await deleteDoc(doc(db,'rooms',oldRoom,'members',uid))}
    catch(err){console.warn('Tidak bisa menghapus keanggotaan:',err)}
  }
  if(!silent) toast('Kamu keluar dari room.');
}
$('logoutBtn').onclick=async()=>{
  await leaveRoom(true); stopClock();
  try{await signOut(auth);toast('Kamu sudah keluar.')}
  catch(e){toast('Gagal keluar: '+e.message)}
};

function makeCode(){
  const chars='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out='';
  for(let i=0;i<6;i++) out+=chars[Math.floor(Math.random()*chars.length)];
  return out;
}
function safeName(s){return String(s||'Player').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function showLobby(code){
  roomCode=code;
  $('roomCode').textContent=code;
  $('drawResult').textContent='';
  $('playerCount').textContent='1 PEMAIN';
  show('lobbyView');
}
async function createRoom(){
  const user=auth.currentUser;
  if(!user){toast('Masuk dulu untuk membuat room.');return}
  const btn=$('createRoomBtn');btn.disabled=true;
  try{
    const roomRef=doc(collection(db,'rooms'));
    let code='';
    let created=false;
    for(let attempt=0;attempt<5&&!created;attempt++){
      code=makeCode();
      const codeRef=doc(db,'roomCodes',code);
      try{
        await runTransaction(db,async tx=>{
          const existing=await tx.get(codeRef);
          if(existing.exists()) throw new Error('CODE_TAKEN');
          tx.set(roomRef,{
            roomCode:code,hostUid:user.uid,status:'waiting',
            visibility:'private',createdAt:serverTimestamp()
          });
          tx.set(codeRef,{roomId:roomRef.id,hostUid:user.uid,status:'waiting',createdAt:serverTimestamp()});
          tx.set(doc(db,'rooms',roomRef.id,'members',user.uid),{
            uid:user.uid,displayName:playerName,ready:true,joinedAt:serverTimestamp()
          });
        });
        created=true;
      }catch(err){if(err.message!=='CODE_TAKEN')throw err}
    }
    if(!created) throw new Error('Gagal membuat kode unik. Coba lagi.');
    currentRoomId=roomRef.id;
    showLobby(code); listenToMembers(roomRef.id);
    toast('Room berhasil dibuat!');
  }catch(err){console.error(err);toast('Gagal membuat room: '+(err.message||'Periksa Rules Firestore.'))}
  finally{btn.disabled=false}
}
async function joinRoom(){
  const user=auth.currentUser;
  const code=$('joinCodeInput').value.trim().toUpperCase();
  if(!user){toast('Masuk dulu untuk bergabung.');return}
  if(!/^[A-HJ-NP-Z2-9]{6}$/.test(code)){toast('Masukkan kode room 6 karakter.');return}
  const btn=$('joinRoomBtn');btn.disabled=true;
  try{
    // Baca dokumen kode terlebih dahulu. Pengguna yang belum menjadi anggota
    // belum diizinkan membaca dokumen room secara langsung.
    const codeSnap=await getDoc(doc(db,'roomCodes',code));
    if(!codeSnap.exists()) throw new Error('Kode room tidak ditemukan.');
    const invite=codeSnap.data();
    if(invite.status!=='waiting') throw new Error('Room sudah dimulai.');
    const roomId=invite.roomId;
    if(typeof roomId!=='string' || !roomId) throw new Error('Kode room tidak valid.');
    // Buat keanggotaan terlebih dahulu; Rules hanya mengizinkan ini saat room waiting.
    await setDoc(doc(db,'rooms',roomId,'members',user.uid),{
      uid:user.uid,displayName:playerName,ready:true,joinedAt:serverTimestamp()
    });
    // Setelah menjadi anggota, pembacaan dokumen room diizinkan oleh Rules.
    const roomSnap=await getDoc(doc(db,'rooms',roomId));
    if(!roomSnap.exists()) throw new Error('Room sudah tidak tersedia.');
    currentRoomId=roomId;
    showLobby(code);listenToMembers(roomId);
    $('joinCodeInput').value='';
    toast('Berhasil bergabung ke room!');
  }catch(err){console.error(err);toast('Tidak bisa bergabung: '+(err.message||'Periksa Rules Firestore.'))}
  finally{btn.disabled=false}
}
function listenToMembers(roomId){
  cleanupRoomListener();
  const membersRef=collection(db,'rooms',roomId,'members');
  memberUnsub=onSnapshot(membersRef,snap=>{
    const members=snap.docs.map(d=>d.data()).sort((a,b)=>{
      const at=a.joinedAt?.toMillis?.()||0, bt=b.joinedAt?.toMillis?.()||0;
      return at-bt;
    });
    $('lobbyPlayers').innerHTML=members.map(m=>{
      const isMe=m.uid===auth.currentUser?.uid;
      const n=safeName(m.displayName||'Player');
      return `<div class="player"><div class="avatar">${n.charAt(0).toUpperCase()}</div><div><b>${n}</b><small>${isMe?'Kamu · terhubung':'Terhubung'}</small></div>${isMe?'<span class="you">KAMU</span>':''}</div>`;
    }).join('')||'<p class="body-copy">Belum ada pemain di room ini.</p>';
    $('playerCount').textContent=`${members.length} PEMAIN`;
  },err=>{
    console.error(err);
    toast('Gagal memuat pemain. Periksa Firestore Rules.');
  });
}
$('createRoomBtn').onclick=createRoom;
$('joinRoomBtn').onclick=joinRoom;
$('joinCodeInput').addEventListener('keydown',e=>{if(e.key==='Enter')joinRoom()});
$('copyCode').onclick=async()=>{
  try{await navigator.clipboard.writeText(roomCode);toast('Kode room disalin')}
  catch{toast('Kode room: '+roomCode)}
};
$('backHome').onclick=async()=>{await leaveRoom();show('homeView')};
$('leaveRoomBtn').onclick=async()=>{await leaveRoom();show('homeView')};

$('drawBtn').onclick=()=>{
  const chosen=playerName;
  $('drawResult').textContent='🎲 Demo: '+chosen+' terpilih menjadi penjaga!';
  setTimeout(startGame,1100);
};
$('backLobby').onclick=()=>{stopClock();show('lobbyView')};
$('endGameBtn').onclick=()=>{stopClock();show('lobbyView');toast('Demo permainan diakhiri')};
function startGame(){
  phase='wait';seconds=60;elapsed=0;hints=0;updateGame();show('gameView');stopClock();
  tick=setInterval(()=>{
    if(phase==='wait'){seconds--;if(seconds<=0){phase='play';toast('Waktu bersembunyi selesai! Game dimulai.')}}
    else{elapsed++;if(elapsed>0&&elapsed%300===0){hints++;toast('Petunjuk zona diperbarui (simulasi)')}}
    updateGame();
  },1000);
}
function stopClock(){if(tick){clearInterval(tick);tick=null}}
function fmt(s){return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')}
function updateGame(){
  const waiting=phase==='wait';
  $('timer').textContent=waiting?fmt(seconds):fmt(elapsed);
  $('timerCaption').textContent=waiting?'Penjaga menunggu pemain bersembunyi':'Waktu permainan berjalan';
  $('nextHint').textContent=waiting?'Zona aktif setelah countdown':'Petunjuk dalam '+fmt(300-(elapsed%300));
  $('hintCount').textContent=hints;
  const scale=Math.max(.22,Math.pow(.72,hints));
  $('zoneCircle').style.width=(190*scale)+'px';$('zoneCircle').style.height=(190*scale)+'px';
  const pct=Math.round(scale*100);$('zoneTag').textContent='ZONA '+pct+'%';$('zonePercent').textContent=pct+'%';
  $('gameMessage').textContent=waiting?'Setelah countdown 60 detik, permainan dimulai. Petunjuk zona pertama muncul setelah 5 menit.':'Permainan berjalan. Zona menyempit setiap 5 menit (simulasi).';
}
