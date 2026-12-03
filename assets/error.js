(function() {
    const params = new URLSearchParams(window.location.search);
    const rawUrl = params.get('url') || '';
    const code = params.get('code') || '';
    const desc = params.get('desc') || '';

    const titleEl = document.getElementById('error-title');
    const codeEl = document.getElementById('error-code');
    const msgEl = document.getElementById('error-message');
    const urlEl = document.getElementById('error-url');
    const iconEl = document.getElementById('error-icon');
    const btnAdvanced = document.getElementById('btn-advanced');
    const advancedPanel = document.getElementById('advanced-panel');
    const advancedDesc = document.getElementById('advanced-desc');
    const btnProceed = document.getElementById('btn-proceed');
    const btnProceedLabel = document.getElementById('btn-proceed-label');
    const btnReload = document.getElementById('btn-reload');
    const btnBack = document.getElementById('btn-back');

    let parsedHost = '';
    try {
        parsedHost = new URL(rawUrl).hostname;
    } catch (_) {
        parsedHost = rawUrl;
    }

    urlEl.textContent = rawUrl || 'about:blank';
    codeEl.textContent = desc ? `NET::${desc}` : (code ? `Error Code: ${code}` : '');

    const isCertError = desc.includes('CERT') || code === '-200' || code === '-201' || code === '-202' || code === '-203' || code === '-207' || code === '-208';
    const isThreatBlocked = desc.includes('BLOCKED_BY_CLIENT') || code === '-20';

    function wireAdvancedBypass(actionName) {
        btnAdvanced.style.display = 'inline-flex';
        btnAdvanced.addEventListener('click', () => {
            advancedPanel.classList.toggle('visible');
            const isVisible = advancedPanel.classList.contains('visible');
            btnAdvanced.querySelector('i').className = isVisible ? 'fa-solid fa-chevron-up' : 'fa-solid fa-chevron-down';
        });
        btnProceed.addEventListener('click', (e) => {
            if (!e || !e.isTrusted) return;
            window.dispatchEvent(new CustomEvent('mise-error-action', {
                detail: { action: actionName, url: rawUrl }
            }));
        });
    }

    if (isCertError) {
        document.title = 'Security Warning - Mise';
        titleEl.textContent = 'Your connection is not private';
        iconEl.className = 'error-icon warning';
        iconEl.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i>';
        msgEl.textContent = `The server at ${parsedHost} presented an untrusted or self-signed certificate. Attackers might be trying to intercept your communication, or the server is a local home service without a public certificate authority.`;

        btnProceedLabel.textContent = `Proceed to ${parsedHost} (unsafe)`;
        advancedDesc.textContent = `Mise Browser prevented this page from loading because its identity could not be verified by your system certificates. If you trust this server (such as a local router, Cockpit, Proxmox, or home NAS), you can bypass this warning.`;
        wireAdvancedBypass('trust-and-reload');
    } else if (isThreatBlocked) {
        document.title = 'Dangerous site blocked - Mise';
        titleEl.textContent = 'Dangerous site blocked';
        iconEl.className = 'error-icon warning';
        iconEl.innerHTML = '<i class="fa-solid fa-shield-halved"></i>';
        msgEl.textContent = `Mise blocked ${parsedHost} because it appears on a malware and phishing threat feed. Pages like this try to steal passwords, payment details or install malicious software.`;

        btnReload.style.display = 'none';
        btnProceedLabel.textContent = `Proceed to ${parsedHost} (unsafe)`;
        advancedDesc.textContent = 'Threat feeds occasionally flag legitimate pages by mistake. Proceeding allows this domain for your current session only. To add a permanent exception, add the domain to Trusted Sites in Preferences.';
        wireAdvancedBypass('bypass-threat-and-reload');
    } else if (desc.includes('CONNECTION_REFUSED')) {
        document.title = 'Unable to connect - Mise';
        titleEl.textContent = 'Unable to connect';
        iconEl.className = 'error-icon danger';
        iconEl.innerHTML = '<i class="fa-solid fa-circle-exclamation"></i>';
        msgEl.textContent = `Mise Browser cannot establish a connection to ${parsedHost}. The service may be stopped or a firewall may be blocking access.`;
    } else if (desc.includes('NAME_NOT_RESOLVED')) {
        document.title = 'Server not found - Mise';
        titleEl.textContent = 'Server not found';
        iconEl.className = 'error-icon neutral';
        iconEl.innerHTML = '<i class="fa-solid fa-globe"></i>';
        msgEl.textContent = `Mise Browser cannot resolve the host ${parsedHost}. Please check the hostname spelling or your DNS configuration.`;
    } else if (desc.includes('INTERNET_DISCONNECTED')) {
        document.title = 'Offline - Mise';
        titleEl.textContent = 'No Internet connection';
        iconEl.className = 'error-icon neutral';
        iconEl.innerHTML = '<i class="fa-solid fa-wifi"></i>';
        msgEl.textContent = 'Your computer appears to be offline. Please verify your network cables and Wi-Fi connection.';
    } else {
        document.title = 'Error - Mise';
        titleEl.textContent = 'Page navigation failed';
        iconEl.className = 'error-icon danger';
        iconEl.innerHTML = '<i class="fa-solid fa-circle-exclamation"></i>';
        msgEl.textContent = `Mise Browser was unable to load ${parsedHost} due to a network error.`;
    }

    btnReload.addEventListener('click', (e) => {
        if (!e || !e.isTrusted) return;
        window.dispatchEvent(new CustomEvent('mise-error-action', {
            detail: { action: 'reload', url: rawUrl }
        }));
    });

    btnBack.addEventListener('click', (e) => {
        if (!e || !e.isTrusted) return;
        window.dispatchEvent(new CustomEvent('mise-error-action', {
            detail: { action: 'back', url: rawUrl }
        }));
    });
})();
