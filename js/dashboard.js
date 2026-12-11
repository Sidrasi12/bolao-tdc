Bolao.Dashboard = {
  currentWeek() {
    const now = new Date();
    const brasilia = new Date(
      now.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' })
    );

    // A semana vira toda terça-feira (08/09/2026 é a terça da Semana 1)
    const weekOneTuesday = new Date(2026, 8, 8, 0, 0, 0, 0);
    const elapsed = brasilia.getTime() - weekOneTuesday.getTime();
    const calculated = Math.floor(elapsed / (7 * 24 * 60 * 60 * 1000)) + 1;

    return Math.max(1, Math.min(22, calculated));
  },

  getWeekLabel(i) {
    if (i <= 18) return `Semana ${i}`;
    if (i === 19) return 'Wild Card';
    if (i === 20) return 'Divisional';
    if (i === 21) return 'Conferências';
    if (i === 22) return 'Super Bowl';
    return `Semana ${i}`;
  },

  weekToStage(week) {
    if (week <= 18) return { stage: 'regular', week };
    return { stage: 'playoffs', week: week - 18 };
  },

  formatPoints(value) {
    return Number(value || 0).toLocaleString('pt-BR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  },

  escape(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));
  },

  compareRows(a, b) {
    if (typeof Bolao.Finance?.compare === 'function') {
      return Bolao.Finance.compare(a, b);
    }
    return (
      b.total - a.total ||
      b.winnerHits - a.winnerHits ||
      b.difficultyHits - a.difficultyHits ||
      a.name.localeCompare(b.name, 'pt-BR')
    );
  },

  sameRank(a, b) {
    if (typeof Bolao.Finance?.same === 'function') {
      return Bolao.Finance.same(a, b);
    }
    return (
      a.total === b.total &&
      a.winnerHits === b.winnerHits &&
      a.difficultyHits === b.difficultyHits
    );
  },

  buildStandings(users, scores, preseasonData, maxOverallWeek = 22) {
    const rows = users.map(u => {
      const userScores = scores.filter(s => {
        if (s.userId !== u.uid) return false;
        const stage = s.stage || 'regular';
        const overallWeek = stage === 'playoffs' ? 18 + Number(s.week || 0) : Number(s.week || 0);
        return overallWeek >= 1 && overallWeek <= maxOverallWeek;
      });

      const regular = userScores
        .filter(s => (s.stage || 'regular') === 'regular')
        .reduce((sum, s) => sum + Number(s.points || 0), 0);

      const playoffs = userScores
        .filter(s => s.stage === 'playoffs')
        .reduce((sum, s) => sum + Number(s.points || 0), 0);

      const userPre = preseasonData.find(p => p.uid === u.uid);
      const preseason = Number(u.preseasonPoints ?? userPre?.points ?? 0);
      const winnerHits = userScores.reduce((sum, s) => sum + Number(s.winnerHits || 0), 0);
      const difficultyHits = userScores.reduce((sum, s) => sum + Number(s.difficultyHits || 0), 0);
      const total = +(regular + playoffs + preseason).toFixed(2);

      return {
        uid: u.uid,
        name: u.name || u.email,
        regular,
        playoffs,
        preseason,
        total,
        winnerHits,
        difficultyHits
      };
    });

    rows.sort((a, b) => this.compareRows(a, b));

    return rows.map((row, idx) => {
      let anchor = idx;
      while (anchor > 0 && this.sameRank(rows[anchor - 1], row)) {
        anchor--;
      }
      const isTie = anchor + 1 < rows.length && this.sameRank(rows[anchor + 1], row);
      const pos = anchor + 1;
      return {
        ...row,
        rank: pos,
        rankLabel: isTie ? `T${pos}º` : `${pos}º`
      };
    });
  },

  getPreviousRoundPodium(prevWeek, users, scores, roundResults) {
    if (prevWeek < 1) return [];

    const { stage, week } = this.weekToStage(prevWeek);
    const docIds = [
      `${BOLAO_CONFIG.season}_${stage}_${week}`,
      stage === 'regular' ? `${BOLAO_CONFIG.season}_${week}` : ''
    ].filter(Boolean);

    const resultDoc = roundResults.find(r => docIds.includes(r.id));

    if (resultDoc && Array.isArray(resultDoc.scores) && resultDoc.scores.length) {
      const sorted = [...resultDoc.scores].sort((a, b) =>
        Number(b.weekPoints || 0) - Number(a.weekPoints || 0) ||
        Number(b.winnerHits || 0) - Number(a.winnerHits || 0) ||
        Number(b.difficultyHits || 0) - Number(a.difficultyHits || 0) ||
        String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR')
      );

      return sorted.slice(0, 3).map((item, i) => ({
        place: i + 1,
        name: item.name || 'Participante',
        points: Number(item.weekPoints || 0)
      }));
    }

    // Fallback caso a rodada esteja apenas em roundScores
    const roundRows = users.map(u => {
      const s = scores.find(
        x =>
          x.userId === u.uid &&
          (x.stage || 'regular') === stage &&
          Number(x.week) === Number(week)
      );
      return {
        name: u.name || u.email,
        points: Number(s?.points || 0),
        winnerHits: Number(s?.winnerHits || 0),
        difficultyHits: Number(s?.difficultyHits || 0)
      };
    }).filter(r => r.points > 0);

    roundRows.sort((a, b) =>
      b.points - a.points ||
      b.winnerHits - a.winnerHits ||
      b.difficultyHits - a.difficultyHits ||
      a.name.localeCompare(b.name, 'pt-BR')
    );

    return roundRows.slice(0, 3).map((item, i) => ({
      place: i + 1,
      name: item.name,
      points: item.points
    }));
  },

  computeMovers(users, scores, preseasonData, referenceWeek) {
    if (referenceWeek < 1) {
      return { climbers: [], fallers: [] };
    }

    const currentStandings = this.buildStandings(users, scores, preseasonData, referenceWeek);
    const previousStandings = this.buildStandings(users, scores, preseasonData, referenceWeek - 1);

    const hasAnyScore = currentStandings.some(r => r.total > 0);
    if (!hasAnyScore) {
      return { climbers: [], fallers: [] };
    }

    const prevMap = new Map(previousStandings.map(r => [r.uid, r]));

    const diffs = currentStandings.map(curr => {
      const prev = prevMap.get(curr.uid);
      const prevRank = prev ? prev.rank : curr.rank;
      const delta = prevRank - curr.rank; // > 0 subiu posições; < 0 caiu posições
      return {
        uid: curr.uid,
        name: curr.name,
        currRank: curr.rank,
        prevRank,
        delta,
        total: curr.total
      };
    });

    const climbers = diffs
      .filter(d => d.delta > 0)
      .sort((a, b) => b.delta - a.delta || a.currRank - b.currRank || b.total - a.total)
      .slice(0, 3);

    const fallers = diffs
      .filter(d => d.delta < 0)
      .sort((a, b) => a.delta - b.delta || b.currRank - a.currRank || a.total - b.total)
      .slice(0, 3);

    return { climbers, fallers };
  },

  async render() {
    const week = this.currentWeek();
    const prevWeek = week - 1;
    localStorage.setItem('bolao_week', String(week));

    Bolao.App.content(`
      <div class="hero">
        <h1>Olá, ${this.escape(Bolao.Auth.user.name)}! 🏈</h1>
        <p>Acompanhe sua pontuação acumulada, o pódio da última rodada e a movimentação na classificação geral.</p>
      </div>

      <div class="grid">
        <div class="card">
          <div class="muted">Rodada atual</div>
          <div class="metric">${this.getWeekLabel(week)}</div>
        </div>
        <div class="card">
          <div class="muted">Pontos acumulados</div>
          <div class="metric" id="my-points">...</div>
        </div>
        <div class="card">
          <div class="muted">Posição na classificação geral</div>
          <div class="metric" id="my-rank">...</div>
        </div>
      </div>

      <div class="card" style="margin-top:16px">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:14px">
          <div>
            <h2 style="margin:0">Pódio da rodada anterior</h2>
            <small class="muted">${prevWeek >= 1 ? `${this.getWeekLabel(prevWeek)} · Atualizado toda terça-feira` : 'Aguardando conclusão da Semana 1 (atualizado toda terça-feira)'}</small>
          </div>
        </div>
        <div id="dash-podium">Carregando pódio...</div>
      </div>

      <div class="form-grid" style="margin-top:16px">
        <div class="card">
          <h2 style="margin:0 0 4px">📈 Subindo a ladeira</h2>
          <small class="muted">Top 3 que mais ganharam posições na classificação geral</small>
          <div id="dash-climbers" style="margin-top:12px">Carregando...</div>
        </div>

        <div class="card">
          <h2 style="margin:0 0 4px">📉 Caindo pelas tabelas</h2>
          <small class="muted">Top 3 que mais perderam posições na classificação geral</small>
          <div id="dash-fallers" style="margin-top:12px">Carregando...</div>
        </div>
      </div>
    `);

    try {
      const [us, ss, rs, ps] = await Promise.all([
        Bolao.db.collection('users').get(),
        Bolao.db.collection('roundScores').where('season', '==', BOLAO_CONFIG.season).get(),
        Bolao.db.collection('roundResults').where('season', '==', BOLAO_CONFIG.season).get(),
        Bolao.db.collectionGroup('preseason').where('season', '==', String(BOLAO_CONFIG.season)).get().catch(() => ({ docs: [] }))
      ]);

      const users = us.docs.map(d => ({ uid: d.id, ...d.data() })).filter(u => u.active !== false);
      const scores = ss.docs.map(d => d.data());
      const roundResults = rs.docs.map(d => ({ id: d.id, ...d.data() }));
      const preseasonData = ps.docs.map(d => ({ uid: d.ref.parent.parent.id, ...d.data() }));

      const standings = this.buildStandings(users, scores, preseasonData, 22);
      const me = standings.find(r => r.uid === Bolao.Auth.user.uid);

      const pointsEl = document.querySelector('#my-points');
      const rankEl = document.querySelector('#my-rank');
      const podiumEl = document.querySelector('#dash-podium');
      const climbersEl = document.querySelector('#dash-climbers');
      const fallersEl = document.querySelector('#dash-fallers');

      if (pointsEl) pointsEl.textContent = this.formatPoints(me?.total || 0);
      if (rankEl) rankEl.textContent = me ? `${me.rankLabel} de ${standings.length}` : '--';

      // Pódio da rodada anterior (1º Ouro, 2º Prata, 3º Bronze abaixo do nome)
      const podium = this.getPreviousRoundPodium(prevWeek, users, scores, roundResults);
      const medals = [
        { icon: '🥇', label: 'Ouro', border: 'rgba(216,166,41,0.55)', bg: 'rgba(216,166,41,0.10)' },
        { icon: '🥈', label: 'Prata', border: 'rgba(192,192,192,0.45)', bg: 'rgba(192,192,192,0.08)' },
        { icon: '🥉', label: 'Bronze', border: 'rgba(205,127,50,0.45)', bg: 'rgba(205,127,50,0.08)' }
      ];

      if (podiumEl) {
        if (!podium.length) {
          podiumEl.innerHTML = `<p class="muted" style="margin:0">${
            prevWeek < 1
              ? 'Ainda estamos na primeira rodada da temporada. O pódio aparecerá na próxima terça-feira.'
              : `A ${this.getWeekLabel(prevWeek)} ainda não foi apurada.`
          }</p>`;
        } else {
          podiumEl.innerHTML = `
            <div class="grid">
              ${[0, 1, 2].map(idx => {
                const entry = podium[idx];
                const m = medals[idx];
                if (!entry) {
                  return `
                    <div class="card" style="text-align:center;border-color:${m.border};background:${m.bg}">
                      <div class="muted" style="font-size:12px;font-weight:700">${idx + 1}º LUGAR</div>
                      <div style="font-weight:700;margin:8px 0">—</div>
                      <div style="font-size:32px;line-height:1">${m.icon}</div>
                    </div>
                  `;
                }
                return `
                  <div class="card" style="text-align:center;border-color:${m.border};background:${m.bg}">
                    <div class="muted" style="font-size:12px;font-weight:700">${idx + 1}º COLOCADO</div>
                    <div style="font-size:17px;font-weight:800;margin:8px 0 6px;color:var(--text)">${this.escape(entry.name)}</div>
                    <div style="font-size:34px;line-height:1;margin:4px 0" title="Medalha de ${m.label}">${m.icon}</div>
                    <small class="muted">${this.formatPoints(entry.points)} pts</small>
                  </div>
                `;
              }).join('')}
            </div>
          `;
        }
      }

      // Movimentação na classificação geral (apenas Top 3 subindo e Top 3 caindo)
      const latestApuradaWeek = scores.reduce((maxW, s) => {
        const w = (s.stage || 'regular') === 'playoffs' ? 18 + Number(s.week || 0) : Number(s.week || 0);
        return w > maxW ? w : maxW;
      }, 0);
      const refWeek = prevWeek >= 1 ? Math.min(prevWeek, latestApuradaWeek || prevWeek) : latestApuradaWeek;
      const { climbers, fallers } = this.computeMovers(users, scores, preseasonData, refWeek);

      if (climbersEl) {
        climbersEl.innerHTML = climbers.length
          ? `<div style="display:grid;gap:8px">${climbers.map((item, idx) => `
              <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:#0a1c16">
                <div>
                  <b>${idx + 1}. ${this.escape(item.name)}</b>
                  <div class="muted" style="font-size:12px">${item.prevRank}º → ${item.currRank}º lugar</div>
                </div>
                <span class="badge" style="background:rgba(24,165,116,0.2);color:#4ee3ad;font-weight:800">▲ +${item.delta}</span>
              </div>
            `).join('')}</div>`
          : '<p class="muted" style="margin:0">Ainda não há variação de posições para exibir.</p>';
      }

      if (fallersEl) {
        fallersEl.innerHTML = fallers.length
          ? `<div style="display:grid;gap:8px">${fallers.map((item, idx) => `
              <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:#0a1c16">
                <div>
                  <b>${idx + 1}. ${this.escape(item.name)}</b>
                  <div class="muted" style="font-size:12px">${item.prevRank}º → ${item.currRank}º lugar</div>
                </div>
                <span class="badge" style="background:rgba(231,76,60,0.2);color:#ff8a7d;font-weight:800">▼ ${item.delta}</span>
              </div>
            `).join('')}</div>`
          : '<p class="muted" style="margin:0">Ainda não há quedas de posições para exibir.</p>';
      }
    } catch (error) {
      const pointsEl = document.querySelector('#my-points');
      const rankEl = document.querySelector('#my-rank');
      const podiumEl = document.querySelector('#dash-podium');
      const climbersEl = document.querySelector('#dash-climbers');
      const fallersEl = document.querySelector('#dash-fallers');

      if (pointsEl) pointsEl.textContent = '--';
      if (rankEl) rankEl.textContent = '--';
      if (podiumEl) podiumEl.innerHTML = '<p class="muted">Não foi possível carregar o pódio.</p>';
      if (climbersEl) climbersEl.innerHTML = '<p class="muted">Não foi possível carregar.</p>';
      if (fallersEl) fallersEl.innerHTML = '<p class="muted">Não foi possível carregar.</p>';
      console.error('Falha ao carregar o dashboard:', error);
    }
  }
};
