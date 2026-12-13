'use strict';

const version = /^[0-9]{1,9}(?:[.][0-9]{1,9})*$/;
const host = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const port = value => Number.isInteger(value) && value >= 1 && value <= 65535;
const slots = value => value === undefined || (Number.isInteger(value) && value >= 1 && value <= 256);
const validHost = value => typeof value === 'string' && host.test(value) && !value.includes('..');

function proxyHosts(value) {
    return typeof value === 'string' ? value.split('#').map(host => host.trim()) : value;
}

function check(config) {
    if (!object(config) || Object.hasOwn(config, 'SchemaVersion') || !version.test(String(config.Version))) {
        throw new Error('A flat config with a valid Version is required.');
    }
    if (config.modded_by !== 'forjad0') throw new Error('Invalid publisher marker.');
    if (typeof config.UrlUpdate !== 'string') throw new Error('UrlUpdate is required.');
    const endpoint = new URL(config.UrlUpdate.trim());
    if (!['http:', 'https:'].includes(endpoint.protocol) || !endpoint.hostname) {
        throw new Error('UrlUpdate must use HTTP or HTTPS.');
    }
    for (const key of ['Servers', 'Networks', 'Udp']) {
        if (!Array.isArray(config[key]) || !config[key].length || !config[key].every(object)) {
            throw new Error(key + ' must be a nonempty array of objects.');
        }
    }
    config.Networks.forEach((network, index) => {
        const fail = () => { throw new Error('Invalid connection settings in Networks[' + index + '].'); };
        if (Object.hasOwn(network, 'Transport') ||
            (Object.hasOwn(network, 'Info') && typeof network.Info !== 'string')) fail();
        switch (network.Info) {
            case 'BHTTP':
                if (!validHost(network.BhttpHost) || !port(network.BhttpPort) ||
                    !slots(network.BhttpDownloadSlots) || !slots(network.BhttpUploadSlots)) fail();
                break;
            case 'SSH_XHTTP': {
                const hosts = proxyHosts(network.XhttpProxyHosts);
                if (!Array.isArray(hosts) || !hosts.length || !hosts.every(validHost) ||
                    !port(network.XhttpProxyPort) || !validHost(network.XhttpHost) || !validHost(network.XhttpSni)) fail();
                break;
            }
        }
    });
    return config;
}

function nextVersion(value) {
    const raw = String(value);
    if (!version.test(raw)) throw new Error('Invalid config revision.');
    const parts = raw.split('.').map(Number);
    for (let i = parts.length - 1; i >= 0; i--) {
        if (parts[i] < 999999999) {
            parts[i]++;
            return parts.length === 1 && typeof value === 'number' ? parts[0] : parts.join('.');
        }
        parts[i] = 0;
    }
    throw new Error('Config revision exhausted.');
}

function compareVersion(a, b) {
    const left = String(a).split('.');
    const right = String(b).split('.');
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
        const difference = Number(left[i] || 0) - Number(right[i] || 0);
        if (difference) return Math.sign(difference);
    }
    return 0;
}

function toFlat(config) {
    if (!object(config) || !Array.isArray(config.Networks)) throw new Error('Invalid config.');
    if (!Object.hasOwn(config, 'SchemaVersion') &&
        config.Networks.every(network => object(network) && !Object.hasOwn(network, 'Transport'))) {
        return config;
    }
    const {SchemaVersion, ...flat} = config;
    if (SchemaVersion !== undefined && SchemaVersion !== 1 && SchemaVersion !== 2) {
        throw new Error('Unknown previous config format.');
    }
    flat.Networks = config.Networks.map(network => {
        if (!object(network)) throw new Error('Invalid network row.');
        const {Transport: t, ...row} = network;
        if (t === undefined || row.Info === 'BHTTP' || row.Info === 'SSH_XHTTP') return row;
        if (!object(t)) throw new Error('Invalid previous transport.');
        switch (t.Mode) {
            case 'LEGACY':
                break;
            case 'BHTTP':
                Object.assign(row, {Info: 'BHTTP', BhttpHost: t.Host, BhttpPort: t.Port});
                if (t.DownloadSlots !== undefined) row.BhttpDownloadSlots = t.DownloadSlots;
                if (t.UploadSlots !== undefined) row.BhttpUploadSlots = t.UploadSlots;
                break;
            case 'SSH_XHTTP':
                Object.assign(row, {Info: 'SSH_XHTTP', XhttpProxyHosts: t.ProxyHosts, XhttpProxyPort: t.ProxyPort,
                    XhttpHost: t.HttpHost, XhttpSni: t.Sni});
                break;
            default:
                throw new Error('Unknown previous transport mode.');
        }
        return row;
    });
    return flat;
}

function toCompatibilityConfig(config) {
    const flat = check(config);
    return {
        ...flat, SchemaVersion: 2,
        Networks: flat.Networks.map(network => {
            const row = {...network, Transport: {Mode: 'LEGACY'}};
            if (row.Info === 'BHTTP') {
                row.Info = 'Proxy';
                row.Transport = {Mode: 'BHTTP', Host: row.BhttpHost, Port: row.BhttpPort};
                if (row.BhttpDownloadSlots !== undefined) row.Transport.DownloadSlots = row.BhttpDownloadSlots;
                if (row.BhttpUploadSlots !== undefined) row.Transport.UploadSlots = row.BhttpUploadSlots;
            } else if (row.Info === 'SSH_XHTTP') {
                row.Info = 'Proxy';
                row.Transport = {Mode: 'SSH_XHTTP', ProxyHosts: proxyHosts(row.XhttpProxyHosts), ProxyPort: row.XhttpProxyPort,
                    HttpHost: row.XhttpHost, Sni: row.XhttpSni};
            }
            for (const key of ['BhttpHost', 'BhttpPort', 'BhttpDownloadSlots', 'BhttpUploadSlots',
                'XhttpProxyHosts', 'XhttpProxyPort', 'XhttpHost', 'XhttpSni']) delete row[key];
            return row;
        })
    };
}

function migrate(config) {
    let flat = toFlat(config);
    if (!Object.hasOwn(flat, 'modded_by')) flat = {...flat, modded_by: 'forjad0'};
    return flat === config ? config : {...check(flat), Version: nextVersion(flat.Version)};
}

module.exports = {check, toFlat, toCompatibilityConfig, migrate, nextVersion, compareVersion};
