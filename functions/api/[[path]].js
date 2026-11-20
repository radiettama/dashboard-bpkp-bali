const KV_KEY = "bpkp_bali_dashboard_state_v1";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      "Cache-Control": "no-store"
    }
  });
}

function normalizeState(rawData) {
  if (!rawData || typeof rawData !== "object") {
    return { pemdaList: [] };
  }
  return {
    ...rawData,
    pemdaList: Array.isArray(rawData.pemdaList) ? rawData.pemdaList : []
  };
}

function getSegments(pathname) {
  const clean = pathname.replace(/^\/+|\/+$/g, "");
  if (!clean) return [];
  const parts = clean.split("/");
  // Mendukung /api/... dan /api.php/... maupun langsung /pemda/... atau /PROV
  if (parts[0] === "api" || parts[0] === "api.php") {
    return parts.slice(1);
  }
  return parts;
}

function isApiOrDataRequest(pathname, method) {
  const clean = pathname.replace(/^\/+|\/+$/g, "");
  if (
    clean === "api" ||
    clean === "api.php" ||
    clean.startsWith("api/") ||
    clean.startsWith("api.php/")
  ) {
    return true;
  }
  if (method !== "GET" && method !== "HEAD") {
    return true;
  }
  const firstSegment = clean.split("/")[0]?.toUpperCase();
  if (firstSegment === "PEMDA" || firstSegment === "PROV") {
    return true;
  }
  return false;
}

async function handleApi(request, env) {
  const method = request.method.toUpperCase();
  const url = new URL(request.url);
  const segments = getSegments(url.pathname);

  if (!env.BPKP_KV) {
    return jsonResponse(
      {
        ok: false,
        connected: false,
        error: "Binding KV 'BPKP_KV' belum dihubungkan di Worker."
      },
      500
    );
  }

  // 1. GET -> Ambil seluruh data dashboard dari Cloudflare KV
  if (method === "GET") {
    const raw = await env.BPKP_KV.get(KV_KEY);
    if (!raw) {
      return jsonResponse({ ok: true, connected: true, status: "empty", pemdaList: [] }, 200);
    }
    const parsed = JSON.parse(raw);
    return jsonResponse(
      {
        ok: true,
        connected: true,
        ...parsed
      },
      200
    );
  }

  // 2. POST -> Simpan seluruh state atau reset data
  if (method === "POST") {
    let body = {};
    try {
      body = await request.json();
    } catch {
      body = {};
    }

    if (body && body.action === "reset") {
      await env.BPKP_KV.delete(KV_KEY);
      return jsonResponse(
        { ok: true, connected: true, message: "Data KV berhasil direset ke bawaan." },
        200
      );
    }

    if (body && Array.isArray(body.pemdaList)) {
      await env.BPKP_KV.put(KV_KEY, JSON.stringify(body));
      return jsonResponse(
        { ok: true, connected: true, message: "Seluruh data berhasil disimpan ke Cloudflare KV." },
        200
      );
    }

    // Jika POST mengirim objek item tunggal (misalnya saat klik simpan item tertentu)
    if (body && typeof body === "object" && Object.keys(body).length > 0) {
      const raw = await env.BPKP_KV.get(KV_KEY);
      const state = normalizeState(raw ? JSON.parse(raw) : null);

      if (body.id) {
        const targetId = String(body.id).toUpperCase();
        const idx = state.pemdaList.findIndex((p) => String(p.id).toUpperCase() === targetId);
        if (idx >= 0) {
          state.pemdaList[idx] = { ...state.pemdaList[idx], ...body, id: state.pemdaList[idx].id };
        } else {
          state.pemdaList.push({ ...body, id: targetId });
        }
      }

      await env.BPKP_KV.put(KV_KEY, JSON.stringify(state));
      return jsonResponse(
        { ok: true, connected: true, message: "Data berhasil disimpan ke Cloudflare KV." },
        200
      );
    }

    return jsonResponse({ ok: false, error: "Format data tidak valid." }, 400);
  }

  // Tentukan target ID untuk PUT / DELETE (mendukung /api/pemda/PROV, /pemda/PROV, atau /PROV)
  const targetIdRaw =
    segments[0] === "pemda" && segments[1]
      ? segments[1]
      : segments[0] && segments[0] !== "api" && segments[0] !== "api.php"
        ? segments[0]
        : null;

  // 3. PUT -> Tambah atau Edit/Update data (termasuk foto)
  if (method === "PUT" && targetIdRaw) {
    const targetId = decodeURIComponent(targetIdRaw).toUpperCase();
    const updatedItem = await request.json();
    const raw = await env.BPKP_KV.get(KV_KEY);
    const state = normalizeState(raw ? JSON.parse(raw) : null);

    const idx = state.pemdaList.findIndex((p) => String(p.id).toUpperCase() === targetId);
    if (idx >= 0) {
      state.pemdaList[idx] = {
        ...state.pemdaList[idx],
        ...updatedItem,
        id: state.pemdaList[idx].id
      };
    } else {
      state.pemdaList.push({ ...updatedItem, id: targetId });
    }

    await env.BPKP_KV.put(KV_KEY, JSON.stringify(state));
    return jsonResponse({ ok: true, connected: true, id: targetId }, 200);
  }

  // 4. DELETE -> Hapus data dari KV
  if (method === "DELETE" && targetIdRaw) {
    const targetId = decodeURIComponent(targetIdRaw).toUpperCase();
    const raw = await env.BPKP_KV.get(KV_KEY);
    const state = normalizeState(raw ? JSON.parse(raw) : null);

    const before = state.pemdaList.length;
    state.pemdaList = state.pemdaList.filter((p) => String(p.id).toUpperCase() !== targetId);

    if (state.pemdaList.length === before) {
      return jsonResponse({ ok: false, error: `Data '${targetId}' tidak ditemukan.` }, 404);
    }

    await env.BPKP_KV.put(KV_KEY, JSON.stringify(state));
    return jsonResponse({ ok: true, connected: true, deletedId: targetId }, 200);
  }

  return jsonResponse({ ok: false, error: "Endpoint tidak ditemukan." }, 404);
}

export default {
  async fetch(request, env, ctx) {
    const method = request.method.toUpperCase();

    if (method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: CORS_HEADERS
      });
    }

    const url = new URL(request.url);
    if (isApiOrDataRequest(url.pathname, method)) {
      try {
        return await handleApi(request, env);
      } catch (err) {
        return jsonResponse(
          { ok: false, error: err.message || "Kesalahan internal server." },
          500
        );
      }
    }

    if (env.ASSETS && typeof env.ASSETS.fetch === "function") {
      return env.ASSETS.fetch(request);
    }

    return new Response("Not Found", { status: 404 });
  }
};
