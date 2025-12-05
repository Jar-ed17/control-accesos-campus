// ==================================================
//   GUARD.JS  — VERSIÓN UNIVERSAL WEB + ANDROID APK
// ==================================================

import { db, auth } from "./firebase-config.js";

import {
    doc, getDoc, updateDoc, collection, addDoc,
    query, where, getDocs, limit, orderBy,
    onSnapshot, increment
} from "https://www.gstatic.com/firebasejs/10.10.0/firebase-firestore.js";

import { signOut } from "https://www.gstatic.com/firebasejs/10.10.0/firebase-auth.js";

// 🔥 Importar plugin nativo SOLO si existe (Android APK)
let BarcodeScanner = null;
if (window.Capacitor) {
    try {
        BarcodeScanner = (await import("@capacitor-community/barcode-scanner")).BarcodeScanner;
    } catch (e) {
        console.warn("BarcodeScanner no disponible en web (normal).");
    }
}

let html5QrCode = null;

document.getElementById("btnAbrirCamara")
    .addEventListener("click", () => iniciarLector());

const resultado = document.getElementById("resultado");
const datosAlumno = document.getElementById("datosAlumno");
const tablaAccesosBody = document.getElementById("tbodyAccesos");

// -------------------------------------------------------------
// DETECTAR APK NATIVO (Capacitor)
// -------------------------------------------------------------
function esAndroidNativo() {
    return !!window.Capacitor?.isNativePlatform?.();
}

// -------------------------------------------------------------
// PERMISO DE CÁMARA PARA WEB
// -------------------------------------------------------------
async function pedirPermisoCamaraWeb() {
    try {
        await navigator.mediaDevices.getUserMedia({ video: true });
        return true;
    } catch (e) {
        alert("Debes permitir el acceso a la cámara.");
        console.error(e);
        return false;
    }
}

// -------------------------------------------------------------
// CONFIG WEB
// -------------------------------------------------------------
function obtenerConfigCamara() {
    return { fps: 10, qrbox: 250 };
}











// ======================================================
// Cargar plugin de cámara nativa SOLO si estamos en APK
// ======================================================
async function getBarcodeScanner() {
    try {
        if (!window.Capacitor || !Capacitor.isNativePlatform()) {
            return null; // Estamos en Web → no cargar plugin
        }

        // Importación dinámica (NO rompe la Web)
        const mod = await import("@capacitor-community/barcode-scanner");
        const scanner = mod.BarcodeScanner;

        await scanner.prepare(); // requerido por Android

        return scanner;

    } catch (err) {
        console.warn("No se pudo cargar BarcodeScanner:", err);
        return null;
    }
}

// -------------------------------------------------------------
// CONTROLADOR PRINCIPAL
// -------------------------------------------------------------
async function iniciarLector() {

    // 1. Intentar Android Nativo
    const scanner = await getBarcodeScanner();

    if (scanner) {
        console.log("📱 Usando cámara nativa (APK)");
        return iniciarLectorNativo(scanner);
    }

    // 2. Si no había plugin → Web
    console.log("🌐 Usando cámara Web (html5-qrcode)");
    return iniciarLectorWEB();
}


// -------------------------------------------------------------
// CÁMARA NATIVA PARA APK
// -------------------------------------------------------------
async function iniciarLectorNativo(BarcodeScanner) {

    const status = await BarcodeScanner.checkPermission({ force: true });

    if (!status.granted) {
        alert("Debes permitir acceso a la cámara.");
        return;
    }

    document.body.classList.add("scanner-active");
    await BarcodeScanner.hideBackground();

    const result = await BarcodeScanner.startScan();

    await BarcodeScanner.showBackground();
    document.body.classList.remove("scanner-active");

    if (result.hasContent) {
        procesarQR(result.content);
    } else {
        alert("No se detectó ningún QR.");
    }
}

// -------------------------------------------------------------
// LECTOR WEB NORMAL — html5-qrcode
// -------------------------------------------------------------
async function iniciarLectorWEB() {

    console.log("🌐 Iniciando cámara Web...");

    const permiso = await pedirPermisoCamaraWeb();
    if (!permiso) return;

    document.getElementById("reader").style.display = "block";

    if (!html5QrCode)
        html5QrCode = new Html5Qrcode("reader");

    html5QrCode.start(
        { facingMode: "environment" },
        obtenerConfigCamara(),
        mensaje => {
            procesarQR(mensaje);
            html5QrCode.stop();
        },
        error => console.log("Intento fallido:", error)
    ).catch(err => {
        console.error("Error iniciando cámara:", err);
        alert("La cámara no se pudo iniciar. Revisa permisos.");
    });
}

// -------------------------------------------------------------
// PROCESAR QR (NO SE MODIFICA NADA)
// -------------------------------------------------------------
async function procesarQR(raw) {

    let qr;
    try { qr = JSON.parse(raw); }
    catch { return mostrarError("QR inválido."); }

    if (qr.rol === "invitado") 
        return procesarInvitado(qr);

    if (!qr.uid || !qr.estacion || !qr.categoria)
        return mostrarError("QR incompleto.");

    const uid = qr.uid.trim();

    const ref = doc(db, "users", uid);
    const snap = await getDoc(ref);

    if (!snap.exists())
        return mostrarError("Usuario no encontrado.");

    const user = snap.data();

    if (!user.activo)
        return mostrarError("Usuario inactivo.");

    mostrarDatos(user);

    const q = query(
        collection(db, "accesos"),
        where("uid", "==", uid),
        where("estado", "==", "entrada")
    );

    const activos = await getDocs(q);

    if (activos.empty) registrarEntrada(uid, user);
    else registrarSalida(activos.docs[0].id, user);
}

// -------------------------------------------------------------
// INVITADOS
// -------------------------------------------------------------
async function procesarInvitado(qr) {

    const ref = doc(db, "invitados", qr.uid);
    const snap = await getDoc(ref);

    if (!snap.exists())
        return mostrarError("Invitado no encontrado.");

    const inv = snap.data();

    if (inv.estado !== "aceptado")
        return mostrarError("Invitado aún no aprobado.");

    const exp = new Date(inv.fechaExpiracion.toDate());

    if (Date.now() > exp)
        return mostrarError("QR expirado.");

    datosAlumno.innerHTML = `
        <p><b>Invitado:</b> ${inv.nombre}</p>
        <p><b>Motivo:</b> ${inv.motivo}</p>
        <p><b>Visita a:</b> ${inv.visita}</p>
        <p><b>Expira:</b> ${exp.toLocaleString()}</p>
    `;

    const q = query(
        collection(db, "accesosInvitados"),
        where("uid", "==", qr.uid),
        where("estado", "==", "entrada")
    );

    const activos = await getDocs(q);

    if (activos.empty)
        return registrarEntradaInvitado(qr.uid, inv);

    registrarSalidaInvitado(activos.docs[0].id, inv);
}

// -------------------------------------------------------------
// REGISTROS INVITADOS
// -------------------------------------------------------------
async function registrarEntradaInvitado(uid, inv) {

    await addDoc(collection(db, "accesosInvitados"), {
        uid,
        nombre: inv.nombre,
        motivo: inv.motivo,
        visita: inv.visita,
        fechaEntrada: new Date().toISOString(),
        fechaSalida: "",
        estado: "entrada",
        validador: auth.currentUser?.email ?? "seguridad"
    });

    mostrarExito("Entrada registrada (Invitado)");
}

async function registrarSalidaInvitado(idDoc, inv) {

    const ref = doc(db, "accesosInvitados", idDoc);

    await updateDoc(ref, {
        fechaSalida: new Date().toISOString(),
        estado: "salida"
    });

    mostrarExito("Salida registrada (Invitado)");
}

// -------------------------------------------------------------
// REGISTRO USUARIOS (sin cambios)
// -------------------------------------------------------------
async function registrarEntrada(uid, user) {
    const estacion = user.estacion;
    const categoria = user.categoria;

    const refEst = doc(db, "estacionamientos", estacion);
    const est = (await getDoc(refEst)).data();

    let campo =
        categoria === "profesor" ? "ocupadosProfesores" :
        categoria === "moto" ? "ocupadosMotos" :
        categoria === "director" ? "ocupadosDirector" :
        "ocupadosGeneral";

    await addDoc(collection(db, "accesos"), {
        uid,
        nombre: user.nombre,
        matricula: user.matricula,
        fechaEntrada: new Date().toISOString(),
        fechaSalida: "",
        estado: "entrada",
        lugar: estacion,
        categoria,
        validador: auth.currentUser?.email ?? "seguridad"
    });

    await updateDoc(refEst, { [campo]: increment(1) });

    mostrarExito("Entrada registrada.");
}

async function registrarSalida(id, user) {

    const ref = doc(db, "accesos", id);
    const acceso = (await getDoc(ref)).data();

    const refEst = doc(db, "estacionamientos", acceso.lugar);
    const est = (await getDoc(refEst)).data();

    let campo =
        acceso.categoria === "profesor" ? "ocupadosProfesores" :
        acceso.categoria === "moto" ? "ocupadosMotos" :
        acceso.categoria === "director" ? "ocupadosDirector" :
        "ocupadosGeneral";

    await updateDoc(ref, {
        fechaSalida: new Date().toISOString(),
        estado: "salida"
    });

    await updateDoc(refEst, {
        [campo]: Math.max(0, est[campo] - 1)
    });

    mostrarExito("Salida registrada.");
}

// -------------------------------------------------------------
// HISTORIAL (sin cambios)
// -------------------------------------------------------------
onSnapshot(
    query(collection(db, "accesos"), orderBy("fechaEntrada", "desc"), limit(8)),
    snap => {
        tablaAccesosBody.innerHTML = "";
        snap.forEach(d => {
            const a = d.data();
            tablaAccesosBody.innerHTML += `
                <tr>
                    <td>${a.nombre}</td>
                    <td>${a.matricula}</td>
                    <td>${a.estado}</td>
                    <td>${new Date(a.fechaEntrada).toLocaleString()}</td>
                </tr>`;
        });
    }
);

onSnapshot(
    query(collection(db, "accesosInvitados"), orderBy("fechaEntrada", "desc"), limit(8)),
    snap => {
        snap.forEach(d => {
            const a = d.data();
            tablaAccesosBody.innerHTML += `
                <tr class="text-primary">
                    <td>${a.nombre}</td>
                    <td>INVITADO</td>
                    <td>${a.estado}</td>
                    <td>${new Date(a.fechaEntrada).toLocaleString()}</td>
                </tr>`;
        });
    }
);

// -------------------------------------------------------------
// OCUPACIÓN (sin cambios)
// -------------------------------------------------------------
const mapA = {
    ocupadosGeneral: document.getElementById("aGeneral"),
    ocupadosProfesores: document.getElementById("aProfs"),
    ocupadosMotos: document.getElementById("aMotos"),
    ocupadosDirector: document.getElementById("aDirector")
};

const mapB = {
    ocupadosGeneral: document.getElementById("bGeneral"),
    ocupadosProfesores: document.getElementById("bProfs"),
    ocupadosMotos: document.getElementById("bMotos"),
    ocupadosDirector: document.getElementById("bDirector")
};

onSnapshot(doc(db, "estacionamientos", "A"), snap => {
    const d = snap.data();
    if (!d) return;

    mapA.ocupadosGeneral.textContent = `${d.ocupadosGeneral}/${d.capacidadGeneral}`;
    mapA.ocupadosProfesores.textContent = `${d.ocupadosProfesores}/${d.capacidadProfesores}`;
    mapA.ocupadosMotos.textContent = `${d.ocupadosMotos}/${d.capacidadMotos}`;
    mapA.ocupadosDirector.textContent = `${d.ocupadosDirector}/${d.capacidadDirector}`;
});

onSnapshot(doc(db, "estacionamientos", "B"), snap => {
    const d = snap.data();
    if (!d) return;

    mapB.ocupadosGeneral.textContent = `${d.ocupadosGeneral}/${d.capacidadGeneral}`;
    mapB.ocupadosProfesores.textContent = `${d.ocupadosProfesores}/${d.capacidadProfesores}`;
    mapB.ocupadosMotos.textContent = `${d.ocupadosMotos}/${d.capacidadMotos}`;
    mapB.ocupadosDirector.textContent = `${d.ocupadosDirector}/${d.capacidadDirector}`;
});

// -------------------------------------------------------------
// UTILIDADES
// -------------------------------------------------------------
function mostrarDatos(user) {
    datosAlumno.innerHTML = `
        <p><b>Nombre:</b> ${user.nombre}</p>
        <p><b>Matrícula:</b> ${user.matricula}</p>
        <p><b>Estacionamiento:</b> ${user.estacion}</p>
        <p><b>Categoría:</b> ${user.categoria}</p>
        <p><b>Estado:</b> Activo</p>`;
}

function mostrarExito(m) {
    resultado.innerHTML = `<span class="success">${m}</span>`;
}

function mostrarError(m) {
    resultado.innerHTML = `<span class="error">${m}</span>`;
}

// -------------------------------------------------------------
// LOGOUT
// -------------------------------------------------------------
document.getElementById("btnLogout").addEventListener("click", async () => {
    await signOut(auth);
    window.location.href = "login.html";
});
