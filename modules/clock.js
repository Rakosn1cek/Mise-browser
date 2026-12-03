// modules/clock.js
// Live clock and date controller for sidebar widget

let clockTimer = null;
let currentClockMode = 'datetime'; // 'datetime' | 'time' | 'seconds'
let isClockEnabled = true;

const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
];

export function getClockData(date = new Date()) {
    const dayIndex = date.getDay();
    const dayNum = date.getDate();
    const monthIndex = date.getMonth();
    const year = date.getFullYear();

    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');

    const shortDate = `${DAYS_SHORT[dayIndex]} ${dayNum} ${MONTHS_SHORT[monthIndex]}`;
    const fullDate = `${DAYS_LONG[dayIndex]}, ${dayNum} ${MONTHS_LONG[monthIndex]} ${year}`;
    const shortTime = `${hours}:${minutes}`;
    const fullTime = `${hours}:${minutes}:${seconds}`;

    return {
        shortDate,
        shortTime,
        fullTime,
        tooltip: `${fullDate}, ${fullTime} (Click to switch format)`
    };
}

export function updateClockUI() {
    if (!isClockEnabled) return;
    const data = getClockData();

    const dateText = currentClockMode === 'time' ? '' : data.shortDate;
    const dateDisplay = currentClockMode === 'time' ? 'none' : 'inline-block';
    const timeText = currentClockMode === 'seconds' ? data.fullTime : data.shortTime;

    // Sidebar clock elements
    const sidebarClockEl = document.getElementById('SidebarClock');
    const sidebarDateEl = document.getElementById('SidebarClockDate');
    const sidebarTimeEl = document.getElementById('SidebarClockTime');

    if (sidebarClockEl) {
        if (sidebarClockEl.title !== data.tooltip) sidebarClockEl.title = data.tooltip;
        if (sidebarDateEl) {
            if (sidebarDateEl.textContent !== dateText) sidebarDateEl.textContent = dateText;
            if (sidebarDateEl.style.display !== dateDisplay) sidebarDateEl.style.display = dateDisplay;
        }
        if (sidebarTimeEl) {
            if (sidebarTimeEl.textContent !== timeText) sidebarTimeEl.textContent = timeText;
        }
    }
}

function scheduleNextTick() {
    if (clockTimer) {
        if (typeof clearTimeout === 'function') clearTimeout(clockTimer);
        clockTimer = null;
    }
    if (!isClockEnabled) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (typeof setTimeout !== 'function') return;

    const nowMs = Date.now();
    const delay = currentClockMode === 'seconds'
        ? (1000 - (nowMs % 1000))
        : (60000 - (nowMs % 60000));

    clockTimer = setTimeout(() => {
        clockTimer = null;
        updateClockUI();
        scheduleNextTick();
    }, delay);
}

export function cycleClockFormat() {
    if (currentClockMode === 'datetime') {
        currentClockMode = 'time';
    } else if (currentClockMode === 'time') {
        currentClockMode = 'seconds';
    } else {
        currentClockMode = 'datetime';
    }

    if (window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
        window.miseAPI.updateBrowserSettings({ clock_format: currentClockMode }).catch(() => {});
    }

    updateClockUI();
    scheduleNextTick();
    return currentClockMode;
}

export function setClockVisibility(visible, { persist = true } = {}) {
    isClockEnabled = !!visible;
    const sidebarClockEl = document.getElementById('SidebarClock');

    if (sidebarClockEl) {
        sidebarClockEl.style.display = isClockEnabled ? 'flex' : 'none';
    }

    const toggleInput = document.getElementById('setting-clock-toggle');
    if (toggleInput) {
        toggleInput.checked = isClockEnabled;
    }

    if (isClockEnabled) updateClockUI();
    scheduleNextTick();

    if (persist && window.miseAPI && typeof window.miseAPI.updateBrowserSettings === 'function') {
        window.miseAPI.updateBrowserSettings({ show_clock: isClockEnabled }).catch(() => {});
    }

    return isClockEnabled;
}

export function toggleClock(force) {
    if (typeof force === 'boolean') {
        return setClockVisibility(force);
    }
    return setClockVisibility(!isClockEnabled);
}

export function initClock() {
    const sidebarClockEl = document.getElementById('SidebarClock');

    if (sidebarClockEl) {
        sidebarClockEl.addEventListener('click', () => {
            cycleClockFormat();
        });
        sidebarClockEl.addEventListener('mouseenter', () => {
            if (!isClockEnabled) return;
            sidebarClockEl.title = getClockData().tooltip;
        });
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                scheduleNextTick();
            } else {
                updateClockUI();
                scheduleNextTick();
            }
        });
    }

    // Load persisted settings
    if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
        window.miseAPI.getBrowserSettings().then((cfg) => {
            if (cfg) {
                if (typeof cfg.show_clock === 'boolean') {
                    setClockVisibility(cfg.show_clock, { persist: false });
                }
                if (cfg.clock_format && ['datetime', 'time', 'seconds'].includes(cfg.clock_format)) {
                    currentClockMode = cfg.clock_format;
                }
            }
            updateClockUI();
            scheduleNextTick();
        }).catch(() => {});
    }

    updateClockUI();
    scheduleNextTick();
}
