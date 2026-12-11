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

  assignRankLabels(sortedRows) {
    return sortedRows.map((row, index) => {
      let anchorIndex = index;
      while (anchorIndex > 0 && typeof Bolao.Finance?.same === 'function' && Bolao.Finance.same(sortedRows[anchorIndex - 1], row)) {
        anchorIndex--;
      }
      const hasTie =
        typeof Bolao.Finance?.same === 'function' &&
        anchorIndex + 1 < sortedRows.length &&
        Bolao.Finance.same(sortedRows[anchorIndex + 1], row);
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
      const items = {};

      this.preseasonColumns.forEach(col => {
        const oficial = gabarito[col.key];
        const palpite = picks[col.key] || '—';
        const temOficial = Boolean(oficial && this.normalizarTexto(oficial) !== 'pendente');
        const acertou = temOficial && this.normalizarTexto(oficial) === this.normalizarTexto(palpite);
        const pts = acertou ? 5 : 0;

        if (temOficial) {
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

      const total = Number(u.preseasonPoints ?? fromGroup?.points ?? pontosCalculados);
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

    return {
      gabarito,
      rows: matrix.sort((a, b) => b.total - a.total || b.acertos - a.acertos || a.name.localeCompare(b.name))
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
                <tr class="\${isMe ? 'me' : ''}">
                  <td class="rk-sticky-col rk-col-rank rank">\${r.rankLabel}</td>
                  <td class="rk-sticky-col-2 rk-col-player">\${this.participantCell(r)}</td>
                  <td class="rk-col-total"><span class="rk-total-pill">${this.formatPts(r.total)}</span></td>${includePlayoffs ? `<td class="rk-stage-cell">${this.formatPts(r.playoffs)}</td>` : ''}
                  \${includePreseason ? `<td class="rk-stage-cell">${this.formatPts(r.preseason)}</td>` : ''}
                  \${weekCells}
                  <td class="rk-stat-cell">\${r.winnerHits}</td>
                  <td class="rk-stat-cell">\${r.difficultyHits}</td>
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

    box.innerHTML =
