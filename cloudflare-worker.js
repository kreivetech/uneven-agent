/**
 * Cloudflare Worker — Uneven AI Global Distribution Proxy & Edge Telemetry Hub
 * 
 * Intercepts requests on the Edge:
 * 1. GET /api/version -> Returns latest version tag dynamically cached from GitHub releases.
 * 2. GET /api/download -> Proxies CLI binaries & Desktop IDE packages (.deb, .dmg, .msi, .exe)
 *                         from private repo and tracks installs/updates in D1.
 * 3. POST /api/telemetry/active -> Receives non-intrusive active device check-ins.
 * 4. GET /api/admin/telemetry -> Secure visual metrics data powered by D1 SQL data.
 * 5. POST /license/verify -> Edge caching layer for license checks.
 */

// ─── HELPER: Detect platform from User-Agent for single-click downloads ─────
function detectPlatformFromUA(ua) {
  if (!ua) return { os: 'linux', arch: 'x64', target: 'linux-x64' };
  const lower = ua.toLowerCase();
  if (lower.includes('win')) {
    return { os: 'win32', arch: 'x64', target: 'win32-x64' };
  }
  if (lower.includes('mac') || lower.includes('darwin')) {
    return { os: 'darwin', arch: 'arm64', target: 'darwin-arm64' };
  }
  if (lower.includes('arm') || lower.includes('aarch64')) {
    return { os: 'linux', arch: 'arm64', target: 'linux-arm64' };
  }
  return { os: 'linux', arch: 'x64', target: 'linux-x64' };
}

// ─── HELPER: Content-Type MIME resolver ─────────────────────────────────────
function getContentType(filename) {
  if (filename.endsWith('.deb')) return 'application/vnd.debian.binary-package';
  if (filename.endsWith('.dmg')) return 'application/x-apple-diskimage';
  if (filename.endsWith('.msi')) return 'application/x-msi';
  if (filename.endsWith('.exe')) return 'application/vnd.microsoft.portable-executable';
  if (filename.endsWith('.zip')) return 'application/zip';
  return 'application/octet-stream';
}

// ─── HELPER: Reusable dynamic GitHub release fetcher with multi-tier cache ──
async function getLatestRelease(env, ctx) {
  const cacheKey = 'https://api.github.com/repos/kreivesler/uneven-releases/releases/latest';
  const cache = caches.default;
  const cacheReq = new Request(cacheKey, {
    headers: {
      'Authorization': `Bearer ${env.GH_PAT}`,
      'User-Agent': 'Uneven-AI-Distribution-Worker',
      'Accept': 'application/vnd.github.v3+json',
    }
  });

  // 1. Check Cloudflare Edge cache first (fastest)
  let cachedRes = await cache.match(cacheReq);
  if (cachedRes) {
    try {
      const data = await cachedRes.json();
      if (data && data.tag_name) return data;
    } catch (_) {}
  }

  // 2. Fetch fresh metadata from GitHub
  try {
    const ghRes = await fetch(cacheReq);
    if (ghRes.ok) {
      const data = await ghRes.json();
      // Cache in Edge for 5 minutes (300s)
      const resToCache = new Response(JSON.stringify(data), {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 's-maxage=300',
        }
      });
      ctx.waitUntil(cache.put(cacheReq, resToCache));

      // Persist into KV as a durable backup
      if (env.LICENSE_KV) {
        ctx.waitUntil(
          env.LICENSE_KV.put('latest_release_metadata', JSON.stringify(data), { expirationTtl: 86400 })
        );
      }
      return data;
    }
  } catch (err) {
    console.error('Failed to fetch latest release from GitHub API:', err);
  }

  // 3. Fallback to durable KV backup if Edge cache missed and GitHub is unreachable
  if (env.LICENSE_KV) {
    try {
      const kvData = await env.LICENSE_KV.get('latest_release_metadata', 'json');
      if (kvData && kvData.tag_name) return kvData;
    } catch (_) {}
  }

  return null;
}

// ─── HELPER: Dynamic release asset matcher ──────────────────────────────────
function resolveReleaseAsset(assets, { product, target, format, os }) {
  if (!assets || assets.length === 0) return null;

  // ── A. Desktop IDE Product (Cockpit) ──────────────────────────────────────
  if (product === 'ide') {
    // Windows IDE (.msi, setup.exe or standalone .exe)
    if (os === 'win32') {
      if (format === 'bin') {
        return assets.find(a => a.name === 'uneven-ui-windows-x64.exe') ||
               assets.find(a => a.name.includes('uneven-ui') && a.name.endsWith('.exe'));
      }
      // Prefer Windows installer (.msi or setup executable)
      return assets.find(a => a.name.endsWith('.msi')) ||
             assets.find(a => (a.name.toLowerCase().includes('setup') || a.name.toLowerCase().includes('installer') || a.name.includes('Uneven')) && a.name.endsWith('.exe') && !a.name.startsWith('uneven-ai-')) ||
             assets.find(a => a.name === 'uneven-ui-windows-x64.exe') ||
             assets.find(a => a.name.endsWith('.exe') && !a.name.startsWith('uneven-ai-'));
    }

    // macOS IDE (.dmg, .app.zip or standalone)
    if (os === 'darwin') {
      if (format === 'bin') {
        return assets.find(a => a.name === 'uneven-ui-darwin-arm64') ||
               assets.find(a => a.name.startsWith('uneven-ui-') && a.name.includes('darwin'));
      }
      if (format === 'zip' || format === 'app') {
        const appZip = assets.find(a => a.name.endsWith('.app.zip') || a.name.endsWith('.zip'));
        if (appZip) return appZip;
      }
      // Prefer .dmg installer, then .app.zip, then standalone binary
      return assets.find(a => a.name.endsWith('.dmg')) ||
             assets.find(a => a.name.endsWith('.app.zip')) ||
             assets.find(a => a.name === 'uneven-ui-darwin-arm64') ||
             assets.find(a => a.name.startsWith('uneven-ui-') && a.name.includes('darwin'));
    }

    // Linux IDE (.deb package or standalone)
    if (format === 'bin') {
      return assets.find(a => a.name === `uneven-ui-${target}`) ||
             assets.find(a => a.name === 'uneven-ui-linux-x64') ||
             assets.find(a => a.name.startsWith('uneven-ui-') && a.name.includes('linux'));
    }
    // Prefer .deb installer, then standalone binary
    return assets.find(a => a.name.endsWith('.deb')) ||
           assets.find(a => a.name === `uneven-ui-${target}`) ||
           assets.find(a => a.name === 'uneven-ui-linux-x64') ||
           assets.find(a => a.name.startsWith('uneven-ui-'));
  }

  // ── B. CLI Product (uneven agent) — 100% Backward Compatible ───────────────
  if (target === 'win32-x64') return assets.find(a => a.name === 'uneven-ai-windows-x64.exe');
  if (target === 'win32-x64-cuda') return assets.find(a => a.name === 'uneven-ai-windows-x64-cuda.exe');
  if (target === 'linux-x64-cuda') return assets.find(a => a.name === 'uneven-ai-linux-x64-cuda');
  if (target === 'linux-arm64') return assets.find(a => a.name === 'uneven-ai-linux-arm64');
  if (target === 'darwin-arm64') return assets.find(a => a.name === 'uneven-ai-darwin-arm64');
  if (target === 'linux-x64') return assets.find(a => a.name === 'uneven-ai-linux-x64');

  // General fallback for CLI
  return assets.find(a => a.name.startsWith('uneven-ai-') && a.name.includes(target)) ||
         assets.find(a => a.name.startsWith('uneven-') && a.name.includes(target));
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Device-ID',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    // ─── 1. POST /api/telemetry/active ──────────────────────────────────────────
    if (pathname === '/api/telemetry/active' && request.method === 'POST') {
      try {
        const payload = await request.json();
        const deviceId = request.headers.get('X-Device-ID') || payload.deviceId;
        
        if (deviceId && env.DB) {
          ctx.waitUntil(
            env.DB.prepare(`
              INSERT INTO active_devices (device_id, os, arch, version, license_tier, license_status, last_seen)
              VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
              ON CONFLICT(device_id) DO UPDATE SET
                version = excluded.version,
                os = excluded.os,
                arch = excluded.arch,
                license_tier = excluded.license_tier,
                license_status = excluded.license_status,
                last_seen = datetime('now')
            `).bind(
              deviceId,
              payload.os || 'unknown',
              payload.arch || 'unknown',
              payload.version || 'unknown',
              payload.licenseTier || 'free',
              payload.licenseStatus || 'inactive'
            ).run().catch(err => console.error('D1 Telemetry active error:', err))
          );
        }

        return Response.json({ status: 'ok' }, { headers: corsHeaders });
      } catch (err) {
        return Response.json({ status: 'error', message: err.message }, { status: 400, headers: corsHeaders });
      }
    }

    // ─── 2. GET /api/admin/telemetry ───────────────────────────────────────────
    if ((pathname === '/api/admin/telemetry' || pathname === '/admin/telemetry') && request.method === 'GET') {
      const authHeader = request.headers.get('Authorization');
      const secret = url.searchParams.get('secret') || 
                     (authHeader && authHeader.startsWith('Bearer ') ? authHeader.substring(7) : null);
      if (!secret || secret !== env.ADMIN_SECRET) {
        return Response.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders });
      }

      if (!env.DB) {
        return Response.json({ error: 'D1 Database binding (DB) is not configured.' }, { status: 500, headers: corsHeaders });
      }

      try {
        // Query Active Device metrics
        const activeStats = await env.DB.prepare(`
          SELECT 
            COUNT(*) as total_devices,
            SUM(CASE WHEN last_seen >= datetime('now', '-1 day') THEN 1 ELSE 0 END) as active_24h,
            SUM(CASE WHEN last_seen >= datetime('now', '-7 day') THEN 1 ELSE 0 END) as active_7d,
            SUM(CASE WHEN last_seen >= datetime('now', '-30 day') THEN 1 ELSE 0 END) as active_30d,
            SUM(CASE WHEN license_tier = 'pro' AND license_status = 'active' THEN 1 ELSE 0 END) as active_pro,
            SUM(CASE WHEN license_tier = 'team' AND license_status = 'active' THEN 1 ELSE 0 END) as active_team
          FROM active_devices
        `).first() || {};

        // Query Platform OS breakdown
        const platformStats = await env.DB.prepare(`
          SELECT os, COUNT(*) as count FROM active_devices GROUP BY os
        `).all();

        // Query aggregated download statistics
        const downloadStats = await env.DB.prepare(`
          SELECT 
            SUM(installs) as total_installs, 
            SUM(updates) as total_updates,
            SUM(CASE WHEN date >= date('now', '-1 day') THEN installs ELSE 0 END) as installs_24h,
            SUM(CASE WHEN date >= date('now', '-1 day') THEN updates ELSE 0 END) as updates_24h,
            SUM(CASE WHEN date >= date('now', '-7 day') THEN installs ELSE 0 END) as installs_7d,
            SUM(CASE WHEN date >= date('now', '-7 day') THEN updates ELSE 0 END) as updates_7d,
            SUM(CASE WHEN date >= date('now', '-30 day') THEN installs ELSE 0 END) as installs_30d,
            SUM(CASE WHEN date >= date('now', '-30 day') THEN updates ELSE 0 END) as updates_30d
          FROM download_stats
        `).first() || {};

        return Response.json({
          activeStats,
          platformStats: platformStats.results || [],
          downloadStats
        }, { headers: corsHeaders });
      } catch (err) {
        return Response.json({ error: `Telemetry query failed: ${err.message}` }, { status: 500, headers: corsHeaders });
      }
    }

    // ─── 3. GET /api/version (Dynamic & Zero-Maintenance) ──────────────────────
    if ((pathname === '/api/version' || pathname === '/version') && request.method === 'GET') {
      try {
        const releaseMeta = await getLatestRelease(env, ctx);
        const version = releaseMeta && releaseMeta.tag_name
          ? releaseMeta.tag_name.replace(/^v/, '')
          : '2.3.0';

        return Response.json({ version }, { 
          headers: { ...corsHeaders, 'Cache-Control': 'public, max-age=300' } 
        });
      } catch (err) {
        return Response.json({ version: '2.3.0' }, { headers: corsHeaders });
      }
    }

    // ─── 4. GET /api/download (Flexible Proxy for CLI & Desktop IDE) ───────────
    if ((pathname === '/api/download' || pathname === '/download') && request.method === 'GET') {
      const userAgent = request.headers.get('User-Agent') || '';
      const autoPlatform = detectPlatformFromUA(userAgent);

      // Determine product: 'cli' (default) or 'ide' (aliases: 'desktop', 'ui', 'cockpit')
      let product = (url.searchParams.get('product') || 'cli').toLowerCase();
      if (['desktop', 'ui', 'cockpit'].includes(product)) {
        product = 'ide';
      }

      // Determine target architecture: explicit query param or auto-detected from User-Agent
      let target = url.searchParams.get('target');
      if (!target) {
        target = autoPlatform.target;
      }

      // Determine format: 'installer' (default for IDE), 'bin' (default for CLI), or specific (.deb, .dmg, .msi)
      let format = (url.searchParams.get('format') || '').toLowerCase();
      const assetType = url.searchParams.get('asset') || '';

      if (!format) {
        if (assetType === 'bin') {
          format = 'bin';
        } else if (product === 'ide') {
          format = 'installer';
        } else {
          format = 'bin';
        }
      }

      // Detect OS family for matching
      let os = 'linux';
      if (target.includes('win') || autoPlatform.os === 'win32') {
        os = 'win32';
      } else if (target.includes('darwin') || target.includes('mac') || autoPlatform.os === 'darwin') {
        os = 'darwin';
      }

      const reason = url.searchParams.get('reason') || 'install'; // 'install' or 'update'

      // Log download statistics inside D1 Database asynchronously
      if (env.DB) {
        const today = new Date().toISOString().split('T')[0]; // Format: 'YYYY-MM-DD'
        ctx.waitUntil(
          env.DB.prepare(`
            INSERT INTO download_stats (date, installs, updates)
            VALUES (?, ?, ?)
            ON CONFLICT(date) DO UPDATE SET
              installs = installs + ?,
              updates = updates + ?
          `).bind(
            today,
            reason === 'update' ? 0 : 1,
            reason === 'update' ? 1 : 0,
            reason === 'update' ? 0 : 1,
            reason === 'update' ? 1 : 0
          ).run().catch(err => console.error('D1 Telemetry download error:', err))
        );
      }

      try {
        const releaseMeta = await getLatestRelease(env, ctx);
        if (!releaseMeta || !releaseMeta.assets) {
          return new Response('Unable to fetch latest release metadata from repository.', { 
            status: 502, 
            headers: corsHeaders 
          });
        }

        const matchedAsset = resolveReleaseAsset(releaseMeta.assets, { product, target, format, os });

        if (!matchedAsset) {
          return new Response(
            `Asset not found in release ${releaseMeta.tag_name || 'latest'} for product="${product}", target="${target}", format="${format}".`,
            { status: 404, headers: corsHeaders }
          );
        }

        const assetRes = await fetch(matchedAsset.url, {
          headers: {
            'Authorization': `Bearer ${env.GH_PAT}`,
            'User-Agent': 'Uneven-AI-Distribution-Worker',
            'Accept': 'application/octet-stream',
          },
          redirect: 'follow', 
        });

        if (!assetRes.ok) {
          return new Response(`Upstream release asset fetch failed: ${assetRes.status}`, {
            status: assetRes.status,
            headers: corsHeaders
          });
        }

        const headers = new Headers(assetRes.headers);
        Object.entries(corsHeaders).forEach(([k, v]) => headers.set(k, v));
        headers.set('Content-Disposition', `attachment; filename="${matchedAsset.name}"`);
        headers.set('Content-Type', getContentType(matchedAsset.name));

        return new Response(assetRes.body, {
          status: assetRes.status,
          headers,
        });
      } catch (err) {
        return new Response(`Internal Proxy Download Error: ${err.message}`, { status: 500, headers: corsHeaders });
      }
    }

    // ─── 5. POST /license/verify ──────────────────────────────────────────────
    if (pathname.endsWith('/license/verify') && request.method === 'POST') {
      try {
        const reqClone = request.clone();
        const body = await reqClone.json();
        const cacheKeyString = `license:${body.key}:${body.machineId}`;

        if (env.LICENSE_KV && body.key && body.machineId) {
          const cachedStatus = await env.LICENSE_KV.get(cacheKeyString, 'json');
          if (cachedStatus) {
            return Response.json(cachedStatus, { headers: corsHeaders });
          }
        }

        const upstreamBase = env.UPSTREAM_API ? env.UPSTREAM_API.replace(/\/$/, '') : 'https://api.uneven.dev';
        const upstreamUrl = `${upstreamBase}${pathname}`;
        const upstreamRes = await fetch(upstreamUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'CF-Connecting-IP': request.headers.get('CF-Connecting-IP') || '',
          },
          body: JSON.stringify(body),
        });

        if (upstreamRes.ok && env.LICENSE_KV && body.key && body.machineId) {
          const resClone = upstreamRes.clone();
          const resData = await resClone.json();
          if (resData && typeof resData.valid === 'boolean') {
            ctx.waitUntil(env.LICENSE_KV.put(cacheKeyString, JSON.stringify(resData), { expirationTtl: 3600 }));
          }
        }

        const finalHeaders = new Headers(upstreamRes.headers);
        Object.entries(corsHeaders).forEach(([k, v]) => finalHeaders.set(k, v));
        return new Response(upstreamRes.body, { status: upstreamRes.status, headers: finalHeaders });
      } catch (err) {
        return new Response('Upstream timeout', { status: 504, headers: corsHeaders });
      }
    }

    // ─── 6. Default Fallback to Upstream API ───────────────────────────────────
    const upstreamBase = env.UPSTREAM_API ? env.UPSTREAM_API.replace(/\/$/, '') : 'https://api.uneven.dev';
    const defaultUpstreamUrl = `${upstreamBase}${pathname}${url.search}`;
    return fetch(new Request(defaultUpstreamUrl, request));
  }
};
