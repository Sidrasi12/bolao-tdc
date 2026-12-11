Bolao.Ranking = {
  preseasonColumns: [
    { key: 'champion', label: 'Campeão' },
    { key: 'runner', label: 'Vice-campeão' },
    { key: 'worst', label: 'Pior time' },
    { key: 'mvp', label: 'MVP' },
    { key: 'div_AFC_Leste', label: 'AFC Leste' },
    { key: 'div_AFC_Oeste', label: 'AFC Oeste' },
    { key: 'div_AFC_Sul', label: 'AFC Sul' },
    { key: 'div_AFC_Norte', label: 'AFC Norte' },
    { key: 'div_NFC_Leste', label: 'NFC Leste' },
    { key: 'div_NFC_Oeste', label: 'NFC Oeste' },
    { key: 'div_NFC_Sul', label: 'NFC Sul' },
    { key: 'div_NFC_Norte', label: 'NFC Norte' },
    { key: 'wcAFC1', label: 'WC AFC 1' },
    { key: 'wcAFC2', label: 'WC AFC 2' },
    { key: 'wcAFC3', label: 'WC AFC 3' },
    { key: 'wcNFC1', label: 'WC NFC 1' },
    { key: 'wcNFC2', label: 'WC NFC 2' },
    { key: 'wcNFC3', label: 'WC NFC 3' }
  ],

  normalizarTexto(texto) {
    if (!texto) return '';
    return texto
      .toString()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, '')
      .trim();
  },

  formatPts(value) {
    const num = Number(value || 0);
    return Number.isInteger(num)
      ? String(num)
      : num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  },

  assignRankLabels(sortedRows, customTieFn = null) {
    const isSame = customTieFn || (typeof Bolao.Finance?.same === 'function' ? Bolao.Finance.same : null);

    return sortedRows.map((row, index) => {
      let anchorIndex = index;
      while (anchorIndex > 0 && isSame && isSame(sortedRows[anchorIndex - 1], row)) {
        anchorIndex--;
      }
      const hasTie =
        isSame &&
        anchorIndex + 1 < sortedRows.length &&
        isSame(sortedRows[anchorIndex + 1], row);
      const posNumber = anchorIndex + 1;
      return {
        ...row,
        rankNumber: posNumber,
        rankLabel: hasTie ? `T${posNumber}` : `${posNumber}`
      };
    });
  },

  participantCell(user) {
    const team = typeof Bolao.teamByAbbr === 'function'
      ? Bolao.teamByAbbr(user.favoriteTeam)
      : null;

    const logoHtml = team?.logo
      ? `<img class="rk-team-logo" src="${team.logo}" alt="${team.abbr}" title="${team.name}">`
      : '';

    return `
      <span class="rk-participant">
        ${logoHtml}
        <span class="rk-participant-name" title="${user.name}">${user.name}</span>
      </span>
    `;
  },

  async render() {
    Bolao.App.content(`
      <div class="section-title">
        <h1>Ranking e premiação</h1>
        <select id="rank-mode" style="width:250px">
          <option value="general">Classificação geral</option>
          <option value="preseason">Pré-temporada</option>
          <option value="accumulated_regular">Temporada regular (Acumulado)</option>
          <option value="accumulated_playoffs">Playoffs (Acumulado)</option>
          <optgroup label="Rodadas - Temporada Regular">
            ${Array.from({ length: 18 }, (_, i) => `<option value="regular_${i + 1}">Rodada ${i + 1}</option>`).join('')}
          </optgroup>
          <optgroup label="Rodadas - Playoffs">
            ${['Wild Card', 'Divisional', 'Finais de Conferência', 'Super Bowl'].map((x, i) => `<option value="playoffs_${i + 1}">${x}</option>`).join('')}
          </optgroup>
        </select>
      </div>
      <div id="finance-summary" class="grid"></div>
      <div class="card" id="ranking" style="margin-top:16px">Carregando...</div>
      <div class="card" id="awards" style="margin-top:16px"></div>
      <div class="card" id="round-details" style="margin-top:16px"></div>
    `);
    document.querySelector('#rank-mode').onchange = e => this.load(e.target.value);
    await this.load('general');
  },

  async source() {
    const [us, ss, rs, ps] = await Promise.all([
      Bolao.db.collection('users').get(),
      Bolao.db.collection('roundScores').where('season', '==', BOLAO_CONFIG.season).get(),
      Bolao.db.collection('roundResults').where('season', '==', BOLAO_CONFIG.season).get(),
      Bolao.db.collectionGroup('preseason').where('season', '==', String(BOLAO_CONFIG.season)).get().catch(() => ({ docs: [] }))
    ]);
    return {
      users: us.docs.map(d => ({ uid: d.id, ...d.data() })).filter(x => x.active !== false),
      scores: ss.docs.map(d => d.data()),
      roundResults: rs.docs.map(d => ({ id: d.id, ...d.data() })),
      preseason: ps.docs.map(d => ({ uid: d.ref.parent.parent.id, ...d.data() }))
    };
  },

  async loadPreseasonMatrix(users, preseasonData = []) {
    const gabSnap = await Bolao.db
      .collection('adminSettings')
      .doc(`preseason_result_${BOLAO_CONFIG.season}`)
      .get();

    const gabData = gabSnap.exists ? (gabSnap.data() || {}) : {};
    const gabarito = gabData.picks || gabData;

    const matrix = await Promise.all(users.map(async u => {
      const fromGroup = preseasonData.find(p => p.uid === u.uid);
      let picks = fromGroup?.picks;

      if (!picks) {
        const preSnap = await Bolao.db
          .collection('userPredictions')
          .doc(u.uid)
          .collection('preseason')
          .doc(String(BOLAO_CONFIG.season))
          .get();
        picks = preSnap.exists ? (preSnap.data().picks || {}) : {};
      }

      let acertos = 0;
      let erros = 0;
      let pontosCalculados = 0;
      let algumOficial = false;
      const items = {};

      this.preseasonColumns.forEach(col => {
        const oficial = gabarito[col.key];
        const palpite = picks[col.key] || '—';
        const temOficial = Boolean(oficial && this.normalizarTexto(oficial) !== 'pendente');
        const acertou = temOficial && this.normalizarTexto(oficial) === this.normalizarTexto(palpite);
        const pts = acertou ? 5 : 0;

        if (temOficial) {
          algumOficial = true;
          if (acertou) {
            acertos++;
            pontosCalculados += pts;
          } else {
            erros++;
          }
        }

        items[col.key] = {
          palpite,
          oficial: temOficial ? oficial : 'Pendente',
          temOficial,
          acertou,
          pts
        };
      });

      // Se houver itens oficiais no gabarito, usa os pontos calculados em tempo real;
      // caso contrário, utiliza o valor salvo no usuário/grupo.
      const total = algumOficial
        ? pontosCalculados
        : Number(u.preseasonPoints ?? fromGroup?.points ?? 0);

      return {
        uid: u.uid,
        name: u.name || u.email,
        favoriteTeam: u.favoriteTeam || '',
        total,
        preseason: total,
        regular: 0,
        playoffs: 0,
        winnerHits: acertos,
        difficultyHits: 0,
        acertos,
        erros,
        items
      };
    }));

    const sorted = matrix.sort((a, b) => b.total - a.total || b.acertos - a.acertos || a.name.localeCompare(b.name));
    const ranked = this.assignRankLabels(sorted, (a, b) => a.total === b.total && a.acertos === b.acertos);

    return {
      gabarito,
      rows: ranked
    };
  },

  rows(users, scores, mode, preseasonData = []) {
    if (mode === 'general') {
      return users.map(u => {
        const userScores = scores.filter(x => x.userId === u.uid);
        const regularScores = userScores.filter(x => x.stage === 'regular' || !x.stage);
        const playoffScores = userScores.filter(x => x.stage === 'playoffs');

        const weeks = {};
        for (let w = 1; w <= 18; w++) {
          const found = regularScores.find(x => Number(x.week) === w);
          weeks[w] = found ? Number(found.points || 0) : null;
        }

        const regular = regularScores.reduce((s, x) => s + Number(x.points || 0), 0);
        const playoffs = playoffScores.reduce((s, x) => s + Number(x.points || 0), 0);
        const userPre = preseasonData.find(p => p.uid === u.uid);
        const preseason = Number(u.preseasonPoints ?? userPre?.points ?? 0);
        const winnerHits = userScores.reduce((s, x) => s + Number(x.winnerHits || 0), 0);
        const difficultyHits = userScores.reduce((s, x) => s + Number(x.difficultyHits || 0), 0);
        const total = +(regular + playoffs + preseason).toFixed(2);

        return {
          uid: u.uid,
          name: u.name || u.email,
          favoriteTeam: u.favoriteTeam || '',
          regular,
          playoffs,
          preseason,
          weeks,
          total,
          winnerHits,
          difficultyHits
        };
      });
    }

    if (mode === 'accumulated_regular') {
      return users.map(u => {
        const a = scores.filter(x => x.userId === u.uid && (x.stage === 'regular' || !x.stage));
        const weeks = {};
        for (let w = 1; w <= 18; w++) {
          const found = a.find(x => Number(x.week) === w);
          weeks[w] = found ? Number(found.points || 0) : null;
        }
        const regular = a.reduce((s, x) => s + Number(x.points || 0), 0);
        const winnerHits = a.reduce((s, x) => s + Number(x.winnerHits || 0), 0);
        const difficultyHits = a.reduce((s, x) => s + Number(x.difficultyHits || 0), 0);
        return {
          uid: u.uid,
          name: u.name || u.email,
          favoriteTeam: u.favoriteTeam || '',
          regular,
          playoffs: 0,
          preseason: 0,
          weeks,
          total: +regular.toFixed(2),
          winnerHits,
          difficultyHits
        };
      });
    }

    if (mode === 'accumulated_playoffs') {
      return users.map(u => {
        const a = scores.filter(x => x.userId === u.uid && x.stage === 'playoffs');
        const rounds = {};
        for (let w = 1; w <= 4; w++) {
          const found = a.find(x => Number(x.week) === w);
          rounds[w] = found ? Number(found.points || 0) : null;
        }
        const playoffs = a.reduce((s, x) => s + Number(x.points || 0), 0);
        const winnerHits = a.reduce((s, x) => s + Number(x.winnerHits || 0), 0);
        const difficultyHits = a.reduce((s, x) => s + Number(x.difficultyHits || 0), 0);
        return {
          uid: u.uid,
          name: u.name || u.email,
          favoriteTeam: u.favoriteTeam || '',
          regular: 0,
          playoffs: +playoffs.toFixed(2),
          preseason: 0,
          rounds,
          total: +playoffs.toFixed(2),
          winnerHits,
          difficultyHits
        };
      });
    }

    const [stage, w] = mode.split('_');
    return users.map(u => {
      const x = scores.find(s => s.userId === u.uid && (s.stage === stage || (stage === 'regular' && !s.stage)) && Number(s.week) === Number(w));
      const points = Number(x?.points || 0);
      return {
        uid: u.uid,
        name: u.name || u.email,
        favoriteTeam: u.favoriteTeam || '',
        regular: stage === 'regular' ? points : 0,
        playoffs: stage === 'playoffs' ? points : 0,
        preseason: 0,
        total: points,
        points,
        winnerHits: Number(x?.winnerHits || 0),
        difficultyHits: Number(x?.difficultyHits || 0)
      };
    });
  },

  renderMatrixTable(box, rows, options = {}) {
    const { includePlayoffs = true, includePreseason = true } = options;
    const ranked = this.assignRankLabels(rows);
    const weekHeaders = Array.from({ length: 18 }, (_, i) => `<th class="rk-week-col">S${i + 1}</th>`).join('');
    const myUid = Bolao.Auth?.user?.uid;

    box.innerHTML = `
      <div class="table-wrap rk-pool-wrap">
        <table class="rk-pool-table">
          <thead>
            <tr>
              <th class="rk-sticky-col rk-col-rank">POS</th>
              <th class="rk-sticky-col-2 rk-col-player">PARTICIPANTE</th>
              <th class="rk-col-total">PONTOS<br>TOTAIS</th>
              ${includePlayoffs ? '<th>PLAYOFFS</th>' : ''}
              ${includePreseason ? '<th>PRÉ-TEMP.</th>' : ''}
              ${weekHeaders}
              <th>ACERTOS<br>VENCEDOR</th>
              <th>ACERTOS<br>VD/VF</th>
            </tr>
          </thead>
          <tbody>
            ${ranked.map(r => {
              const isMe = r.uid === myUid;
              const weekCells = Array.from({ length: 18 }, (_, i) => {
                const val = r.weeks?.[i + 1] ?? null;
                return `<td class="rk-week-cell ${val === null ? 'is-empty' : ''}"><span>${val === null ? '—' : this.formatPts(val)}</span></td>`;
              }).join('');

              return `
                <tr class="${isMe ? 'me' : ''}">
                  <td class="rk-sticky-col rk-col-rank rank">${r.rankLabel}</td>
                  <td class="rk-sticky-col-2 rk-col-player">${this.participantCell(r)}</td>
                  <td class="rk-col-total"><span class="rk-total-pill">${this.formatPts(r.total)}</span></td>
                  ${includePlayoffs ? `<td class="rk-stage-cell">${this.formatPts(r.playoffs)}</td>` : ''}
                  ${includePreseason ? `<td class="rk-stage-cell">${this.formatPts(r.preseason)}</td>` : ''}
                  ${weekCells}
                  <td class="rk-stat-cell">${r.winnerHits}</td>
                  <td class="rk-stat-cell">${r.difficultyHits}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  },

  renderPlayoffsTable(box, rows) {
    const ranked = this.assignRankLabels(rows);
    const myUid = Bolao.Auth?.user?.uid;

    box.innerHTML = `
      <div class="table-wrap rk-pool-wrap">
        <table class="rk-pool-table">
          <thead>
            <tr>
              <th class="rk-sticky-col rk-col-rank">POS</th>
              <th class="rk-sticky-col-2 rk-col-player">PARTICIPANTE</th>
              <th>WILD CARD</th>
              <th>DIVISIONAL ROUND</th>
              <th>CONFERÊNCIA</th>
              <th>SUPER BOWL</th>
              <th class="rk-col-total">TOTAL PLAYOFFS</th>
              <th>ACERTOS<br>VENCEDOR</th>
              <th>ACERTOS<br>VD/VF</th>
            </tr>
          </thead>
          <tbody>
            ${ranked.map(r => {
              const isMe = r.uid === myUid;
              const roundCells = [1, 2, 3, 4].map(w => {
                const val = r.rounds?.[w] ?? null;
                return `<td class="rk-week-cell ${val === null ? 'is-empty' : ''}"><span>${val === null ? '—' : this.formatPts(val)}</span></td>`;
              }).join('');

              return `
                <tr class="${isMe ? 'me' : ''}">
                  <td class="rk-sticky-col rk-col-rank rank">${r.rankLabel}</td>
                  <td class="rk-sticky-col-2 rk-col-player">${this.participantCell(r)}</td>
                  ${roundCells}
                  <td class="rk-col-total"><span class="rk-total-pill">${this.formatPts(r.playoffs)}</span></td>
                  <td class="rk-stat-cell">${r.winnerHits}</td>
                  <td class="rk-stat-cell">${r.difficultyHits}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  },

  renderSingleRoundTable(box, rows) {
    const ranked = this.assignRankLabels(rows);
    const myUid = Bolao.Auth?.user?.uid;

    box.innerHTML = `
      <div class="table-wrap rk-pool-wrap">
        <table class="rk-pool-table">
          <thead>
            <tr>
              <th class="rk-sticky-col rk-col-rank">POS</th>
              <th class="rk-sticky-col-2 rk-col-player">PARTICIPANTE</th>
              <th class="rk-col-total">PONTOS DA<br>RODADA</th>
              <th>ACERTOS<br>VENCEDOR</th>
              <th>ACERTOS<br>VD/VF</th>
            </tr>
          </thead>
          <tbody>
            ${ranked.map(r => `
              <tr class="${r.uid === myUid ? 'me' : ''}">
                <td class="rk-sticky-col rk-col-rank rank">${r.rankLabel}</td>
                <td class="rk-sticky-col-2 rk-col-player">${this.participantCell(r)}</td>
                <td class="rk-col-total"><span class="rk-total-pill">${this.formatPts(r.total)}</span></td>
                <td class="rk-stat-cell">${r.winnerHits}</td>
                <td class="rk-stat-cell">${r.difficultyHits}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  },

  async load(mode) {
    const box = document.querySelector('#ranking');
    const awardsBox = document.querySelector('#awards');
    const detail = document.querySelector('#round-details');
    box.textContent = 'Carregando...';
    awardsBox.innerHTML = '';
    detail.innerHTML = '';

    try {
      const data = await this.source();
      const f = Bolao.Finance.summary(data.users);
      const myUid = Bolao.Auth?.user?.uid;

      document.querySelector('#finance-summary').innerHTML = `
        <div class="card"><div class="muted">Participantes ativos</div><div class="metric">${f.participants}</div></div>
        <div class="card"><div class="muted">Arrecadação</div><div class="metric">${Bolao.Finance.money(f.total)}</div></div>
        <div class="card"><div class="muted">Prêmio por rodada</div><div class="metric">${Bolao.Finance.money(f.roundPrize)}</div></div>
      `;

      if (mode === 'preseason') {
        const { gabarito, rows } = await this.loadPreseasonMatrix(data.users, data.preseason);
        const gabaritoRow = `
          <tr class="gabarito-row" data-is-gabarito="true" style="background:rgba(255,255,255,0.06);border-bottom:2px solid rgba(255,255,255,0.15)">
            <td class="rk-sticky-col rk-col-rank">★</td>
            <td class="rk-sticky-col-2 rk-col-player"><b>Gabarito Oficial</b></td>
            <td class="rk-col-total"><b>—</b></td>
            <td class="rk-stat-cell"><b>—</b></td>
            ${this.preseasonColumns.map(col => {
              const val = gabarito[col.key];
              const isPend = !val || this.normalizarTexto(val) === 'pendente';
              return `<td><small class="${isPend ? 'muted' : ''}">${isPend ? 'Pendente' : val}</small></td>`;
            }).join('')}
          </tr>
        `;

        box.innerHTML = `
          <div class="table-wrap rk-pool-wrap">
            <table class="rk-pool-table" style="white-space:nowrap">
              <thead>
                <tr>
                  <th class="rk-sticky-col rk-col-rank">POS</th>
                  <th class="rk-sticky-col-2 rk-col-player">PARTICIPANTE</th>
                  <th class="rk-col-total">TOTAL</th>
                  <th>ACERTOS / ERROS</th>
                  ${this.preseasonColumns.map(col => `<th>${col.label}</th>`).join('')}
                </tr>
              </thead>
              <tbody>
                ${gabaritoRow}
                ${rows.map(r => `
                  <tr class="${r.uid === myUid ? 'me' : ''}">
                    <td class="rk-sticky-col rk-col-rank rank">${r.rankLabel}</td>
                    <td class="rk-sticky-col-2 rk-col-player">${this.participantCell(r)}</td>
                    <td class="rk-col-total"><span class="rk-total-pill">${this.formatPts(r.total)}</span></td>
                    <td class="rk-stat-cell"><span style="color:#27ae60">${r.acertos}✓</span> / <span style="color:#e74c3c">${r.erros}✕</span></td>
                    ${this.preseasonColumns.map(col => {
                      const item = r.items[col.key];
                      if (!item.temOficial) {
                        return `<td><div>${item.palpite}</div><small class="muted">0 pts (Aguardando)</small></td>`;
                      }
                      const badge = item.acertou
                        ? `<small style="color:#27ae60;font-weight:bold">+${item.pts} pts ✓</small>`
                        : `<small style="color:#e74c3c">0 pts ✕</small>`;
                      return `<td><div>${item.palpite}</div>${badge}</td>`;
                    }).join('')}
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
        this.renderAwards(mode, data, rows, f);
        return;
      }

      const rows = this.rows(data.users, data.scores, mode, data.preseason).sort((a, b) => Bolao.Finance.compare(a, b));

      if (mode === 'general') {
        this.renderMatrixTable(box, rows, { includePlayoffs: true, includePreseason: true });
      } else if (mode === 'accumulated_regular') {
        this.renderMatrixTable(box, rows, { includePlayoffs: false, includePreseason: false });
      } else if (mode === 'accumulated_playoffs') {
        this.renderPlayoffsTable(box, rows);
      } else {
        this.renderSingleRoundTable(box, rows);
      }

      this.renderAwards(mode, data, rows, f);
      if (mode.includes('_') && mode !== 'accumulated_regular' && mode !== 'accumulated_playoffs') {
        await this.details(mode);
      }
    } catch (e) {
      box.textContent = 'Erro ao carregar ranking: ' + e.message;
    }
  },

  renderAwards(mode, data, rows, f) {
    const box = document.querySelector('#awards');
    const { users, scores, roundResults } = data;

    if (mode === 'general') {
      const regularRows = this.rows(users, scores, 'accumulated_regular', data.preseason).sort((a, b) => Bolao.Finance.compare(a, b));
      const playoffRows = this.rows(users, scores, 'accumulated_playoffs', data.preseason).sort((a, b) => Bolao.Finance.compare(a, b));

      const regAwards = Bolao.Finance.accumulatedAwards(regularRows, f.regularPool);
      const playAwards = Bolao.Finance.accumulatedAwards(playoffRows, f.playoffPool);
      const finalAwards = Bolao.Finance.finalAwards(rows, f.finalPool, f.percentages);

      const hasPlayoffPoints = playoffRows.some(r => r.playoffs > 0);

      const weekWinnersList = [];
      for (let i = 1; i <= 18; i++) {
        const res = roundResults.find(r => r.id === `${BOLAO_CONFIG.season}_regular_${i}` || r.id === `${BOLAO_CONFIG.season}_${i}`);
        if (res && res.scores && res.scores.length) {
          const sortedScores = [...res.scores].sort((a, b) => b.weekPoints - a.weekPoints);
          const topPts = sortedScores[0].weekPoints;
          if (topPts > 0) {
            const winners = sortedScores.filter(s => s.weekPoints === topPts).map(s => s.name).join(', ');
            weekWinnersList.push(`<tr><td>Semana ${i}</td><td>${winners}</td><td>${Bolao.Finance.money(f.roundPrize / sortedScores.filter(s => s.weekPoints === topPts).length)} cada</td></tr>`);
          }
        }
      }
      const playoffNames = ['Wild Card', 'Divisional', 'Finais de Conferência', 'Super Bowl'];
      for (let i = 1; i <= 3; i++) {
        const res = roundResults.find(r => r.id === `${BOLAO_CONFIG.season}_playoffs_${i}`);
        if (res && res.scores && res.scores.length) {
          const sortedScores = [...res.scores].sort((a, b) => b.weekPoints - a.weekPoints);
          const topPts = sortedScores[0].weekPoints;
          if (topPts > 0) {
            const winners = sortedScores.filter(s => s.weekPoints === topPts).map(s => s.name).join(', ');
            weekWinnersList.push(`<tr><td>${playoffNames[i - 1]}</td><td>${winners}</td><td>${Bolao.Finance.money(f.roundPrize / sortedScores.filter(s => s.weekPoints === topPts).length)} cada</td></tr>`);
          }
        }
      }

      const financialSummary = users.map(u => {
        let prizeTotal = 0;
        const userName = u.name || u.email;
        const finalMatch = finalAwards.find(x => x.name === userName);
        if (finalMatch) prizeTotal += finalMatch.amount;

        const regMatch = regAwards.find(x => x.name === userName);
        if (regMatch) prizeTotal += regMatch.amount;

        if (hasPlayoffPoints) {
          const playMatch = playAwards.find(x => x.name === userName);
          if (playMatch) prizeTotal += playMatch.amount;
        }

        roundResults.forEach(res => {
          if (res.scores && res.scores.length) {
            const sorted = [...res.scores].sort((a, b) => b.weekPoints - a.weekPoints);
            const top = sorted[0].weekPoints;
            if (top > 0) {
              const winners = sorted.filter(s => s.weekPoints === top);
              const isWinner = winners.some(s => s.uid === u.uid || s.name === userName);
              if (isWinner && !res.id.includes('playoffs_4')) {
                prizeTotal += (f.roundPrize / winners.length);
              }
            }
          }
        });

        const netBalance = prizeTotal - 100;
        return { name: userName, prizeTotal, netBalance };
      }).sort((a, b) => b.prizeTotal - a.prizeTotal);

      box.innerHTML = `
        <h2>Premiação e Balanço Financeiro</h2>

        <h3>🏆 Classificação Geral (Final)</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Posição</th><th>Participante</th><th>Prêmio Estimado</th></tr></thead>
            <tbody>
              ${finalAwards.length ? finalAwards.map((x, i) => `<tr><td><b>${i + 1}º</b></td><td>${x.name}</td><td><b>${Bolao.Finance.money(x.amount)}</b></td></tr>`).join('') : '<tr><td colspan="3" class="muted">A definir</td></tr>'}
            </tbody>
          </table>
        </div>

        <h3>🏈 Campeão da Temporada Regular</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Posição</th><th>Participante</th><th>Prêmio Estimado</th></tr></thead>
            <tbody>
              ${regAwards.length ? regAwards.map((x, i) => `<tr><td><b>${i + 1}º</b></td><td>${x.name}</td><td><b>${Bolao.Finance.money(x.amount)}</b></td></tr>`).join('') : '<tr><td colspan="3" class="muted">A definir</td></tr>'}
            </tbody>
          </table>
        </div>

        <h3>⭐ Campeão dos Playoffs</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Posição</th><th>Participante</th><th>Prêmio Estimado</th></tr></thead>
            <tbody>
              ${hasPlayoffPoints && playAwards.length ? playAwards.map((x, i) => `<tr><td><b>${i + 1}º</b></td><td>${x.name}</td><td><b>${Bolao.Finance.money(x.amount)}</b></td></tr>`).join('') : '<tr><td colspan="3" class="muted">Aguardando apuração dos playoffs</td></tr>'}
            </tbody>
          </table>
        </div>

        <h3>📅 Vencedores das Rodadas Premiadas</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Rodada / Etapa</th><th>Vencedor(es)</th><th>Prêmio</th></tr></thead>
            <tbody>
              ${weekWinnersList.length ? weekWinnersList.join('') : '<tr><td colspan="3" class="muted">Nenhuma rodada apurada até o momento.</td></tr>'}
            </tbody>
          </table>
        </div>

        <h3>💵 Balanço Financeiro (Quanto cada um vai receber ou pagar)</h3>
        <p class="muted">Baseado na taxa de inscrição de R$ 100,00 e nos prêmios conquistados até o momento.</p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Participante</th><th>Total de Prêmios</th><th>Saldo Líquido (Receber / Pagar)</th></tr></thead>
            <tbody>
              ${financialSummary.map(item => `
                <tr>
                  <td><b>${item.name}</b></td>
                  <td>${Bolao.Finance.money(item.prizeTotal)}</td>
                  <td><span style="color: ${item.netBalance >= 0 ? 'var(--gold, #27ae60)' : '#e74c3c'}"><b>${item.netBalance >= 0 ? '+ ' : ''}${Bolao.Finance.money(item.netBalance)}</b> ${item.netBalance >= 0 ? '(A receber)' : '(A pagar)'}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <h3>💰 Resumo dos Fundos de Premiação</h3>
        <div class="table-wrap">
          <table>
            <tr><th>Fundo</th><th>Valor Total</th></tr>
            <tr><td>Premiação Final (Classificação Geral)</td><td>${Bolao.Finance.money(f.finalPool)}</td></tr>
            <tr><td>Temporada Regular (Acumulado)</td><td>${Bolao.Finance.money(f.regularPool)}</td></tr>
            <tr><td>Playoffs (Acumulado)</td><td>${Bolao.Finance.money(f.playoffPool)}</td></tr>
            <tr><td>21 Rodadas (Premiação por rodada)</td><td>${Bolao.Finance.money(f.roundPool)}</td></tr>
          </table>
        </div>
      `;
    } else if (mode === 'preseason') {
      box.innerHTML = `
        <h2>Pontuação da Pré-temporada</h2>
        <p class="muted">Desempenho dos participantes nos palpites de longo prazo da pré-temporada (+5 pts por acerto).</p>
      `;
    } else if (mode === 'accumulated_regular') {
      const reg = Bolao.Finance.accumulatedAwards(rows, f.regularPool);
      box.innerHTML = `
        <h2>Premiação da Temporada Regular (Acumulado)</h2>
        <p>Fundo total da temporada regular: <strong>${Bolao.Finance.money(f.regularPool)}</strong></p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Posição</th><th>Participante</th><th>Prêmio Estimado</th></tr></thead>
            <tbody>
              ${reg.length ? reg.map((x, i) => `<tr><td><b>${i + 1}º</b></td><td>${x.name}</td><td><b>${Bolao.Finance.money(x.amount)}</b></td></tr>`).join('') : '<tr><td colspan="3" class="muted">A definir</td></tr>'}
            </tbody>
          </table>
        </div>
      `;
    } else if (mode === 'accumulated_playoffs') {
      const play = Bolao.Finance.accumulatedAwards(rows, f.playoffPool);
      box.innerHTML = `
        <h2>Premiação dos Playoffs (Acumulado)</h2>
        <p>Fundo total dos playoffs: <strong>${Bolao.Finance.money(f.playoffPool)}</strong></p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Posição</th><th>Participante</th><th>Prêmio Estimado</th></tr></thead>
            <tbody>
              ${rows.some(r => r.playoffs > 0) && play.length ? play.map((x, i) => `<tr><td><b>${i + 1}º</b></td><td>${x.name}</td><td><b>${Bolao.Finance.money(x.amount)}</b></td></tr>`).join('') : '<tr><td colspan="3" class="muted">Aguardando apuração dos playoffs</td></tr>'}
            </tbody>
          </table>
        </div>
      `;
    } else {
      const [stage, w] = mode.split('_');
      const eligible = stage === 'regular' || (stage === 'playoffs' && +w <= 3);
      const a = eligible ? Bolao.Finance.roundAwards(rows, f.roundPrize) : [];
      box.innerHTML = eligible ? `
        <h2>Prêmio da Rodada</h2>
        <p>Valor total do prêmio desta rodada: <strong>${Bolao.Finance.money(f.roundPrize)}</strong></p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Participante</th><th>Prêmio da Rodada</th></tr></thead>
            <tbody>
              ${a.length ? a.map(x => `<tr><td>${x.name}</td><td><b>${Bolao.Finance.money(x.amount)}</b></td></tr>`).join('') : '<tr><td colspan="2" class="muted">A definir após a apuração da rodada.</td></tr>'}
            </tbody>
          </table>
        </div>
      ` : `
        <h2>Premiação da Etapa</h2>
        <p>O Super Bowl pontua nos playoffs e na classificação geral, mas não possui prêmio específico de rodada conforme o regulamento.</p>
      `;
    }
  },

  async details(mode) {
    const [stage, w] = mode.split('_');
    const ids = [`${BOLAO_CONFIG.season}_${stage}_${w}`, stage === 'regular' ? `${BOLAO_CONFIG.season}_${w}` : ''];
    let d = null;
    for (const id of ids.filter(Boolean)) {
      const x = await Bolao.db.collection('roundResults').doc(id).get();
      if (x.exists) { d = x; break; }
    }
    const box = document.querySelector('#round-details');
    if (!d) {
      box.innerHTML = '<p class="muted">Esta etapa ainda não foi apurada.</p>';
      return;
    }
    const x = d.data();
    box.innerHTML = `
      <h2>Detalhamento da etapa</h2>
      ${(x.scores || []).map(s => `
        <details>
          <summary><b>${s.name}</b> · ${s.weekPoints.toFixed(2)} pontos</summary>
          <div class="table-wrap">
            <table>
              <tr><th>Jogo</th><th>Palpite</th><th>Resultado</th><th>Pontos</th></tr>
              ${s.details.map(g => `
                <tr>
                  <td>${g.away} × ${g.home}</td>
                  <td>${g.pick ? g.pick.winner + ' ' + g.pick.difficulty : 'Sem palpite'}</td>
                  <td>${g.result.winner} ${g.result.difficulty}</td>
                  <td>${g.total.toFixed(2)}</td>
                </tr>
              `).join('')}
            </table>
          </div>
        </details>
      `).join('')}
    `;
  }
};
