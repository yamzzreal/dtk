'use strict';

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const net = require('net');

const DB_PATH = path.join(__dirname, 'ip_health.json');
const INTERVAL_MS = 5 * 60 * 1000;
const MAX_HISTORY = 1000;

let timer = null;
let inFlight = false;

function readStore() {
    try {
        if (!fs.existsSync(DB_PATH)) return { currentIP: null, history: [] };
        const parsed = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
        return {
            currentIP: typeof parsed.currentIP === 'string' ? parsed.currentIP : null,
            history: Array.isArray(parsed.history) ? parsed.history : []
        };
    } catch (error) {
        console.error('[IP MONITOR] Gagal membaca ip_health.json:', error.message);
        return { currentIP: null, history: [] };
    }
}

function writeStore(store) {
    const tempPath = `${DB_PATH}.${process.pid}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tempPath, DB_PATH);
}

async function fetchPublicIP() {
    const response = await axios.get('https://api.ipify.org?format=json', {
        timeout: 12000,
        headers: { 'Accept': 'application/json' }
    });
    const ip = String(response.data && response.data.ip || '').trim();
    if (!net.isIP(ip)) throw new Error('Layanan IP mengembalikan alamat IP yang tidak valid');
    return ip;
}

async function checkIP() {
    if (inFlight) return { status: 'BUSY', ...readStore() };
    inFlight = true;
    const store = readStore();

    try {
        const ip = await fetchPublicIP();
        const changed = store.currentIP !== ip;
        const record = {
            ip,
            status: 'DETECTED',
            changed,
            checkedAt: new Date().toISOString(),
            source: 'api.ipify.org'
        };

        store.currentIP = ip;
        store.lastCheckedAt = record.checkedAt;
        store.lastError = null;
        store.history.unshift(record);
        store.history = store.history.slice(0, MAX_HISTORY);
        writeStore(store);

        if (changed) console.log(`[IP MONITOR] IP publik terdeteksi/berubah: ${ip}`);
        return record;
    } catch (error) {
        const record = {
            ip: store.currentIP,
            status: 'ERROR',
            error: String(error.message || error).slice(0, 300),
            checkedAt: new Date().toISOString()
        };
        store.lastCheckedAt = record.checkedAt;
        store.lastError = record.error;
        store.history.unshift(record);
        store.history = store.history.slice(0, MAX_HISTORY);
        try { writeStore(store); } catch (writeError) {
            console.error('[IP MONITOR] Gagal menyimpan riwayat:', writeError.message);
        }
        console.error('[IP MONITOR] Pemeriksaan gagal:', record.error);
        return record;
    } finally {
        inFlight = false;
    }
}

function startIPMonitor() {
    if (timer) return;
    checkIP().catch(error => console.error('[IP MONITOR] Pemeriksaan awal gagal:', error.message));
    timer = setInterval(() => {
        checkIP().catch(error => console.error('[IP MONITOR] Pemeriksaan berkala gagal:', error.message));
    }, INTERVAL_MS);
    if (typeof timer.unref === 'function') timer.unref();
    console.log('[IP MONITOR] Aktif; interval 5 menit.');
}

function stopIPMonitor() {
    if (timer) clearInterval(timer);
    timer = null;
}

function getIPStatus() {
    return readStore();
}

module.exports = { startIPMonitor, stopIPMonitor, checkIP, getIPStatus };
