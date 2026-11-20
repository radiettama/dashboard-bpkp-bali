const KV_KEY = "bpkp_bali_dashboard_state_v1";

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Cache-Control": "no-store"
    }
  });
}

export async function onRequest(context) {
  const { request, env, params } = context;
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization"
      }
    });
  }

  if (!env.BPKP_KV) {
    return jsonResponse(
      { ok: false, error: "Binding KV 'BPKP_KV' belum dihubungkan di pengaturan Cloudflare Pages." },
      500
    );
  }

  const pathSegments = Array.isArray(params.path) ? params.path : [];

  try {
    // 1. GET /api -> Ambil seluruh data dashboard dari Cloudflare KV
    if (method === "GET") {
      const raw = await env.BPKP_KV.get(KV_KEY);
      if (!raw) {
        return jsonResponse({ status: "empty" }, 200);
      }
      return jsonResponse(JSON.parse(raw), 200);
    }

    // 2. POST /api -> Simpan seluruh state (atau reset data)
    if (method === "POST") {
      const body = await request.json();

      if (body && body.action === "reset") {
        await env.BPKP_KV.delete(KV_KEY);
        return jsonResponse({ ok: true, message: "Data KV berhasil direset ke bawaan." }, 200);
      }

      if (!body || !Array.isArray(body.pemdaList)) {
        return jsonResponse({ ok: false, error: "Format data tidak valid: pemdaList wajib ada." }, 400);
      }

      await env.BPKP_KV.put(KV_KEY, JSON.stringify(body));
      return jsonResponse({ ok: true, message: "Seluruh data berhasil disimpan ke Cloudflare KV." }, 200);
    }

    // 3. PUT /api/pemda/:id -> Tambah atau Edit/Update 1 Pemda (termasuk foto)
    if (method === "PUT" && pathSegments[0] === "pemda" && pathSegments[1]) {
      const targetId = decodeURIComponent(pathSegments[1]).toUpperCase();
      const updatedItem = await request.json();
      const raw = await env.BPKP_KV.get(KV_KEY);

      if (!raw) {
        return jsonResponse({ ok: false, error: "State awal belum tersimpan di KV." }, 404);
      }

      const state = JSON.parse(raw);
      state.pemdaList = Array.isArray(state.pemdaList) ? state.pemdaList : [];
      const idx = state.pemdaList.findIndex((p) => String(p.id).toUpperCase() === targetId);

      if (idx >= 0) {
        state.pemdaList[idx] = { ...state.pemdaList[idx], ...updatedItem, id: state.pemdaList[idx].id };
      } else {
        state.pemdaList.push({ ...updatedItem, id: targetId });
      }

      await env.BPKP_KV.put(KV_KEY, JSON.stringify(state));
      return jsonResponse({ ok: true, id: targetId }, 200);
    }

    // 4. DELETE /api/pemda/:id -> Hapus 1 Pemda dari database
    if (method === "DELETE" && pathSegments[0] === "pemda" && pathSegments[1]) {
      const targetId = decodeURIComponent(pathSegments[1]).toUpperCase();
      const raw = await env.BPKP_KV.get(KV_KEY);

      if (!raw) {
        return jsonResponse({ ok: false, error: "State awal belum tersimpan di KV." }, 404);
      }

      const state = JSON.parse(raw);
      const before = (state.pemdaList || []).length;
      state.pemdaList = (state.pemdaList || []).filter((p) => String(p.id).toUpperCase() !== targetId);

      if (state.pemdaList.length === before) {
        return jsonResponse({ ok: false, error: `Pemda '${targetId}' tidak ditemukan.` }, 404);
      }

      await env.BPKP_KV.put(KV_KEY, JSON.stringify(state));
      return jsonResponse({ ok: true, deletedId: targetId }, 200);
    }

    return jsonResponse({ ok: false, error: "Endpoint tidak ditemukan." }, 404);
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || "Kesalahan internal server." }, 500);
  }
}
