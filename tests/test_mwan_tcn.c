/* SPDX-License-Identifier: GPL-2.0-or-later */
/* Host C11 unit tests (ASan + UBSan) for rtl9617c-mwan-tcn 1D-TCN engine. */
#define MWAN_TCN_NO_MAIN
#include "../src/mwan-tcn.c"

static int g_pass = 0, g_fail = 0;

#define CHECK(name, cond) do { \
	if (cond) { g_pass++; } \
	else { g_fail++; fprintf(stderr, "FAIL [%s] at line %d\n", (name), __LINE__); } \
} while (0)

int main(void) {
	CHECK("param_count_362", TCN_PARAM_COUNT == 362);
	CHECK("weights_bytes_1448", sizeof(MwanTcnWeights) == 362 * sizeof(float));
	CHECK("base_weights_finite", tcn_weights_finite(&BASE_WEIGHTS));

	MwanTcnState *st = calloc(1, sizeof(*st));
	CHECK("alloc_state", st != NULL);
	tcn_state_init(st);

	float idle_x[TCN_SEQ_LEN][TCN_IN_CH];
	float cong_x[TCN_SEQ_LEN][TCN_IN_CH];
	float loss_x[TCN_SEQ_LEN][TCN_IN_CH];
	for (int t = 0; t < TCN_SEQ_LEN; t++) {
		idle_x[t][0] = 0.05f; idle_x[t][1] = 0.02f; idle_x[t][2] = 0.01f; idle_x[t][3] = 0.01f; idle_x[t][4] = 0.00f;
		cong_x[t][0] = clampf(0.20f + 0.05f * (float)t, 0.0f, 1.0f);
		cong_x[t][1] = clampf(0.20f + 0.05f * (float)t, 0.0f, 1.0f);
		cong_x[t][2] = clampf(0.05f + 0.05f * (float)t, 0.0f, 1.0f);
		cong_x[t][3] = clampf(0.05f + 0.03f * (float)t, 0.0f, 1.0f);
		cong_x[t][4] = t > 10 ? 0.02f * (float)(t - 10) : 0.0f;
		loss_x[t][0] = 0.30f; loss_x[t][1] = 0.20f; loss_x[t][2] = 0.65f; loss_x[t][3] = 0.70f; loss_x[t][4] = 0.55f;
	}

	/* 1. Pretrained zero-cold-start inference accuracy */
	MwanTcnPred p_idle = tcn_predict_wan(st, idle_x, 10);
	MwanTcnPred p_cong = tcn_predict_wan(st, cong_x, 10);
	MwanTcnPred p_loss = tcn_predict_wan(st, loss_x, 10);
	CHECK("idle_low_risk", p_idle.risk < 0.20f);
	CHECK("idle_high_stab", p_idle.stability > 0.85f);
	CHECK("cong_high_risk", p_cong.risk > 0.80f);
	CHECK("loss_low_stab", p_loss.stability < 0.25f);
	CHECK("idle_factor_above_cong", p_idle.factor > p_cong.factor);

	/* 2. CBF Safety Shield hard clamps [0.25, 1.50] and eff_weight >= 1 */
	CHECK("cbf_clamp_idle", p_idle.factor >= CBF_MIN_FACTOR && p_idle.factor <= CBF_MAX_FACTOR);
	CHECK("cbf_clamp_cong", p_cong.factor >= CBF_MIN_FACTOR && p_cong.factor <= CBF_MAX_FACTOR);
	MwanTcnPred p_minw = tcn_predict_wan(st, cong_x, 1);
	CHECK("cbf_never_zeros_weight", p_minw.eff_weight >= 1);

	/* 3. Self-supervised idle-time fine-tuning with L2 anchor */
	float custom_x[TCN_SEQ_LEN][TCN_IN_CH];
	for (int t = 0; t < TCN_SEQ_LEN; t++) {
		custom_x[t][0] = 0.45f; custom_x[t][1] = 0.45f;
		custom_x[t][2] = 0.25f; custom_x[t][3] = 0.20f; custom_x[t][4] = 0.05f;
	}
	MwanTcnCache before_c, after_c;
	tcn_forward(&st->w, custom_x, &before_c);
	float target_c = 0.82f, target_s = 0.65f;
	float err_before = fabsf(before_c.y[0] - target_c);
	for (int i = 0; i < 40; i++)
		tcn_observe_sample(st, custom_x, target_c, target_s);
	int trained = tcn_idle_finetune(st, 60, 0.01f, 0.02f);
	CHECK("finetune_ran", trained == 60 && st->train_steps == 60);
	tcn_forward(&st->w, custom_x, &after_c);
	float err_after = fabsf(after_c.y[0] - target_c);
	CHECK("finetune_reduces_error", err_after < err_before);
	CHECK("finetune_weights_finite", tcn_weights_finite(&st->w));

	/* 4. State save/load round-trip */
	const char *tmp_path = "/tmp/test_mwan_tcn_state.bin";
	CHECK("state_save", tcn_state_save(st, tmp_path) == 0);
	MwanTcnState *st2 = calloc(1, sizeof(*st2));
	CHECK("state_load", tcn_state_load(st2, tmp_path) == 1);
	CHECK("state_roundtrip_steps", st2->train_steps == 60 && st2->ring_count == 40);
	remove(tmp_path);

	/* 5. CBF Circuit Breaker triggers on persistent MAE > 0.28 and falls back safely */
	tcn_state_init(st);
	for (int i = 0; i < 30; i++)
		tcn_observe_sample(st, idle_x, 0.99f, 0.01f); /* adversarial huge error */
	CHECK("cbf_breaker_trips", st->breaker_tripped == 1);
	MwanTcnPred p_fb = tcn_predict_wan(st, loss_x, 10);
	CHECK("cbf_fallback_flag", p_fb.formula_fallback == 1);
	CHECK("cbf_fallback_clamped", p_fb.factor >= CBF_MIN_FACTOR && p_fb.factor <= CBF_MAX_FACTOR);

	/* 6. Reset restores base weights & clears breaker */
	tcn_state_init(st);
	CHECK("reset_clears_breaker", st->breaker_tripped == 0 && st->train_steps == 0);

	/* 7. Concurrent multi-WAN TCP handshake RTT prober (loopback listener + refused port) */
	{
		int lfd = socket(AF_INET, SOCK_STREAM, 0);
		CHECK("probe_listen_sock", lfd >= 0);
		struct sockaddr_in la;
		memset(&la, 0, sizeof(la));
		la.sin_family = AF_INET;
		la.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
		la.sin_port = 0;
		socklen_t lalen = sizeof(la);
		int ok_bind = (lfd >= 0 && bind(lfd, (struct sockaddr *)&la, sizeof(la)) == 0 &&
		               listen(lfd, 8) == 0 && getsockname(lfd, (struct sockaddr *)&la, &lalen) == 0);
		CHECK("probe_listen_ready", ok_bind);
		int lport = ntohs(la.sin_port);

		MwanTcpProbeWan wans[2];
		memset(wans, 0, sizeof(wans));
		snprintf(wans[0].id, sizeof(wans[0].id), "wan1");
		snprintf(wans[0].src_ip, sizeof(wans[0].src_ip), "127.0.0.1");
		snprintf(wans[1].id, sizeof(wans[1].id), "wan2");
		snprintf(wans[1].src_ip, sizeof(wans[1].src_ip), "127.0.0.1");

		MwanTcpProbeRes res[2];
		int cnt = mwan_probe_tcp_multi("127.0.0.1", lport, 500, wans, 2, res);
		CHECK("probe_tcp_count", cnt == 2);
		CHECK("probe_tcp_both_ok", res[0].ok == 1 && res[1].ok == 1);
		CHECK("probe_tcp_rtt_valid", res[0].rtt_ms > 0.0 && res[0].rtt_ms < 250.0 &&
		                             res[1].rtt_ms > 0.0 && res[1].rtt_ms < 250.0);

		/* Invalid IP rejected cleanly */
		CHECK("probe_tcp_bad_ip", mwan_probe_tcp_multi("not-an-ip", 443, 200, wans, 1, res) == -1);
		if (lfd >= 0)
			close(lfd);

		/* Closed port fails cleanly with refused */
		MwanTcpProbeRes res2[1];
		int cnt2 = mwan_probe_tcp_multi("127.0.0.1", lport, 300, wans, 1, res2);
		CHECK("probe_tcp_closed_fails", cnt2 == 1 && res2[0].ok == 0);
	}

	free(st);
	free(st2);
	printf("test_mwan_tcn.c: %d passed, %d failed\n", g_pass, g_fail);
	return g_fail == 0 ? 0 : 1;
}
