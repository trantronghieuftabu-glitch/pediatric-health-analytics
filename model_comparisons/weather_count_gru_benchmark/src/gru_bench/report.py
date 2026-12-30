"""Analysis/reporting from saved predictions only; never fits any model."""
import numpy as np
import pandas as pd
from .common import EXPERIMENT, M2, POISSON, read_json, save_json, save_csv, output, run_path


def markdown(frame):
    lines = ['| ' + ' | '.join(map(str, frame.columns)) + ' |', '| ' + ' | '.join(['---'] * len(frame.columns)) + ' |']
    for row in frame.itertuples(index=False, name=None):
        lines.append('| ' + ' | '.join(f'{v:.6f}' if isinstance(v, float) else str(v) for v in row) + ' |')
    return '\n'.join(lines)


def build_report(run):
    base = run_path(run)
    destination = EXPERIMENT / 'reports/GRU_COMPARISON_REPORT.md'
    if destination.exists():
        raise FileExistsError('Report exists; refusing overwrite')
    if not (base / 'test_results.json').exists():
        with output(destination).open('x', encoding='utf-8') as handle:
            handle.write('# GRU Weather Count H14\n\nPARTIAL: chưa đủ full experiment/Test. Không công bố model thắng.\n')
        return
    result = read_json(base / 'test_results.json')
    selected = read_json(base / 'selection_lock.json')
    final = read_json(base / 'final_lock.json')
    manifest = read_json(EXPERIMENT / 'data/shared/manifest.json')
    recipe = read_json(base / 'recipe.json')
    cfg = recipe['config']
    comparison = pd.read_csv(base / 'comparison.csv')
    trials = pd.read_csv(base / 'validation_summary.csv')
    per = pd.read_csv(base / 'predictions/test_per_disease.csv', dtype={'disease_group_id': str})
    prior = pd.read_csv(POISSON / 'reports/test_per_disease.csv', dtype={'disease_group_id': str})
    reference = prior[prior.algorithm == 'lightgbm'][['disease_group_id', 'MAE', 'RMSE']].rename(columns={'MAE': 'LightGBM_MAE', 'RMSE': 'LightGBM_RMSE'})
    support = pd.read_csv(M2 / 'validation/pre_phase2_audit/disease_count_support_221.csv', dtype={'disease_group_id': str},
                          usecols=['disease_group_id', 'disease_group_name', 'train_nonzero_count', 'descriptive_support_group'])
    delta = per.merge(reference, on='disease_group_id', validate='one_to_one').merge(support, on='disease_group_id', validate='one_to_one')
    delta['GRU_minus_LightGBM_MAE'] = delta.MAE - delta.LightGBM_MAE
    delta['GRU_minus_LightGBM_RMSE'] = delta.RMSE - delta.LightGBM_RMSE
    if len(delta) != 221:
        raise ValueError('Missing disease in report comparison')
    for name, frame in [('comparison.csv', comparison), ('validation_trials.csv', trials),
                        ('test_per_disease.csv', per), ('per_disease_vs_LightGBM.csv', delta),
                        ('most_improved.csv', delta.sort_values('GRU_minus_LightGBM_MAE').head(10)),
                        ('most_degraded.csv', delta.sort_values('GRU_minus_LightGBM_MAE', ascending=False).head(10))]:
        save_csv(EXPERIMENT / 'reports' / name, frame)
    grouped = delta.groupby('descriptive_support_group', observed=True).agg(
        groups=('disease_group_id', 'size'), GRU_MAE=('MAE', 'mean'), LightGBM_MAE=('LightGBM_MAE', 'mean'))
    save_csv(EXPERIMENT / 'reports/support_bands.csv', grouped.reset_index())
    improvement = {'improved': int((delta.GRU_minus_LightGBM_MAE < 0).sum()),
                   'degraded': int((delta.GRU_minus_LightGBM_MAE > 0).sum()),
                   'tied': int((delta.GRU_minus_LightGBM_MAE == 0).sum())}
    gru = comparison[comparison.algorithm == 'multioutput_gru'].iloc[0]
    light = comparison[comparison.algorithm == 'lightgbm'].iloc[0]
    validation_win = float(gru['Validation_NDCG@5']) > float(light['Validation_NDCG@5'])
    recommendation = ('GRU là ứng viên đáng xem xét theo Validation trong phạm vi hồi cứu này; chưa đủ để thay production.' if validation_win else
                      'Tiếp tục giữ LightGBM M2. GRU chưa vượt LightGBM theo chỉ số chính trên Validation; không có cơ sở thay model hiện hành.')
    save_json(EXPERIMENT / 'reports/comparison.json', {
        'status': 'PASS_WITH_FINDINGS', 'GRU_selected_trial': selected['selected']['trial'],
        'comparison': result['comparison'], 'recommendation_based_on_Validation': recommendation,
        'Test_used_to_select_or_retune': False, 'improvement_counts': improvement,
        'historical_Test_reused': True, 'production_integration': False})
    plots(base, comparison, selected, delta)
    counts = []
    for path in sorted((EXPERIMENT / 'artifacts/runs').glob('*/final_lock.json')):
        item = read_json(path)
        counts.append({'run': path.parent.name, 'scope': item['scope'],
                       'candidate_networks': 2, 'final_refit_networks': 1,
                       'epoch_checkpoints': len(list(path.parent.rglob('epoch_*.pt')))})
    history = selected['selected']['history']
    best_history = next(h for h in history if h['epoch'] == selected['selected']['best_epoch'])
    timings = pd.DataFrame([
        {'phase': r['trial'] + ' selection', 'seconds': r['seconds'], 'epochs': r['epochs_ran']}
        for r in selected['all_trials']] + [{'phase': 'final Train+Validation refit', 'seconds': final['seconds'], 'epochs': final['epochs']}])
    save_csv(EXPERIMENT / 'reports/timing.csv', timings)
    text = f'''# GRU 7 ngày cho Weather AI Count V2 — so sánh hồi cứu

Ngày **06/11/2026**. **PASS_WITH_FINDINGS**. Module nghiên cứu offline, không tích hợp production.

## GRU làm gì?

GRU đọc chuỗi từ ngày cũ đến mới, dùng trạng thái ẩn để giữ thông tin của những ngày trước. Thí nghiệm này dùng **một mạng chia sẻ** bộ mã hóa thời tiết cho **221 đầu ra**, mỗi đầu ra là số lượt bệnh viện kỳ vọng trong H14, không phải xác suất mắc bệnh cá nhân. Ba thuật toán cây trước dùng 221 model độc lập mỗi thuật toán. Xem [GRU PyTorch 2.10](https://docs.pytorch.org/docs/2.10/generated/torch.nn.GRU.html).

## Dữ liệu và cửa sổ

Đọc cùng raw hourly M2 `weather_disease_ai_count_v2/data/raw/weather/weather_hcm_history.csv`. Tái sử dụng trực tiếp hàm frozen `read_weather_hourly`, `build_daily_weather`, `build_weather_features`; không tạo pipeline weather khác hoặc tải dataset mới. Có 1.581 ngày đủ 24 giờ/ngày. Chuỗi thật **D−6..D**, không reshape giả vector 45 features, không có D+1..D+13.

13 biến/ngày theo thứ tự đã audit:

`{', '.join(manifest['daily_feature_order'])}`

Daily gồm nhiệt độ/độ ẩm mean/max/min, gió mean/max, lượng mưa tổng, gust max, ngày có mưa và weather code mode (hòa lấy mã nhỏ hơn), rounding theo M2. Có kiểm thử độc lập từ raw hourly cho mọi ngày và đối chiếu với current features ở toàn bộ context M2.

Static tại D: age_group, gender, month, season, day_of_year_sin/cos. Ba categorical dùng embedding; month/sin/cos là numeric. Weather Code vẫn là số. Không có history encounters trong input.

| Split | Context | Weather tensor | Target |
|---|---:|---|---|
| Train | 12864 | [12864,7,13] | [12864,221] |
| Validation | 2748 | [2748,7,13] | [2748,221] |
| Test | 2772 | [2772,7,13] | [2772,221] |

Cùng canonical IDs/thứ tự và target H14 **D..D+13**. Dùng `poisson_bench.dataset.shared.M2Dataset`, không copy-paste loader nhãn. Split và purge 13 ngày giữ nguyên; không đổi chính sách sparse-positive/missing-valid-pair=0 của M2. Giữ **40 ngày coverage bệnh viện chưa xác định**, không khẳng định đó là zero thật. Không mở workbook bệnh nhân.

Scaler z-score fit trên toàn bộ timestep của Train context (ngày lặp giữa các cửa sổ được giữ theo trọng số context). Mapping và target mean khởi tạo bias chỉ từ Train. **Không refit scaler trên Validation/Test**, kể cả khi final refit Train+Validation. Manifest/hash tại `data/shared/`; không lưu bản sao raw bệnh nhân.

**So sánh cùng nguồn, nhãn, IDs và split; không phải ablation chỉ thay thuật toán.** GRU giữ thứ tự và giá trị từng ngày, gồm weather code của 7 ngày; M2 chỉ có code tại D và các thống kê tổng hợp 3D/7D. GRU còn chia sẻ tham số giữa bệnh. Vì vậy chênh lệch không được quy hoàn toàn cho riêng kiến trúc GRU.

## Kiến trúc và protocol đã khóa

Seed 42, CPU {cfg['threads']} threads; device CPU để kiểm soát tài nguyên, không dùng môi trường production. PyTorch {recipe['versions']['torch']}.

- GRU một tầng, unidirectional, hidden 32 hoặc 64; không Attention/Transformer/LSTM/ensemble.
- Embedding tuổi/giới/mùa 4/2/2 chiều + 3 numeric → dense {cfg['static_hidden']}.
- Ghép hidden GRU + static → dense {cfg['head_hidden']}, ReLU, dropout {cfg['dropout']} → 221 đầu ra.
- **Softplus + {cfg['prediction_floor']}** cho Poisson mean dương, không phải raw log-score. Bias ban đầu từ Train mean với floor {cfg['bias_mean_floor']}.
- AdamW, lr {cfg['learning_rate']}, weight decay {cfg['weight_decay']}, batch {cfg['batch_size']}, gradient clip {cfg['gradient_clip_norm']}.
- Tối đa {cfg['max_epochs']} epoch, patience {cfg['patience']}, chọn epoch theo Validation NDCG@5 (tolerance 1e−6, hòa xét MAE). Hai trial được khai báo trước; không chọn seed/config sau Test.
- Loss `PoissonNLLLoss(log_input=False, full=False)`: mean λ−y·log(λ+eps), bỏ hằng log(y!), nên loss có thể âm. Không nhầm với mean Poisson deviance. [Loss docs](https://docs.pytorch.org/docs/2.10/generated/torch.nn.PoissonNLLLoss.html).
- Sau selection, mạng mới seed 42 refit Train+Validation đúng best epoch đã khóa, không early stopping lại. Epoch checkpoints lưu riêng, không ghi đè; resume khôi phục optimizer, RNG và shuffle theo epoch.

## Validation — dùng để chọn

{markdown(trials[['trial', 'parameters', 'best_epoch', 'epochs_ran', 'NDCG@5', 'MAE', 'seconds']])}

Chọn **{selected['selected']['trial']}**, best epoch **{selected['selected']['best_epoch']}** trước Test. Tại epoch đó: Train Poisson NLL không hằng={best_history['training_Poisson_NLL_without_constant']:.6f}, Validation NLL={best_history['validation_Poisson_NLL_without_constant']:.6f}. Validation trong bảng là model Train-only; không báo Validation in-sample sau refit như holdout.

## Test — kiểm tra hồi cứu bổ sung

Tái sử dụng trực tiếp `poisson_bench.evaluation.metrics.evaluate`: gain tuyến tính actual count, discount log2, stable tie theo thứ tự 221 IDs. Query all-zero loại khỏi NDCG/Recall, Precision tính cả all-zero; MAE/RMSE/deviance tính mọi pair. Prediction floor trong metric deviance giống benchmark cũ. Không dùng định nghĩa evaluator mới.

{markdown(comparison[['algorithm', 'Validation_NDCG@5', 'NDCG@5', 'MAE', 'RMSE', 'Precision@5', 'Recall@5', 'Mean_Poisson_Deviance']])}

Test có {int(gru.valid_ranking_queries)} query ranking hợp lệ và {int(gru.zero_relevance_queries)} query all-zero, giống ba thuật toán cũ. Kiểm tra actual matrix, query/disease IDs và tái tính metrics từ ba archive cũ đều khớp. Không retrain LightGBM/XGBoost/CatBoost. Test chỉ mở sau khi final refit xong và khóa lựa chọn; không train/tune lại sau Test.

Normalized predictions NPZ/CSV.gz tại `artifacts/runs/{run}/predictions/`, có query_id, disease_group_id, actual_count_h14, predicted_count_h14, model, split. Các CSV/JSON ở `reports/` phục vụ luận văn; không có dữ liệu nhận dạng bệnh nhân.

## Theo nhóm bệnh và chi phí

So với LightGBM, GRU giảm MAE ở **{improvement['improved']}** nhóm, tăng ở **{improvement['degraded']}**, hòa {improvement['tied']}. Báo đủ 221 nhóm trong `per_disease_vs_LightGBM.csv`, không loại nhóm kém hoặc chỉ chọn ví dụ đẹp. Biểu đồ thời gian dùng cố định nhóm 169/cohort C00, không chọn theo sai số. Đếm số nhóm cải thiện không thay thế chỉ số chính NDCG@5.

{markdown(timings)}

Thời gian selection gồm train + Validation inference/metric mỗi epoch, chưa gồm ghi checkpoint. Refit timer đo training; Test load+inference {result['inference_seconds_including_load']:.6f} giây cho toàn bộ 2.772 context. Không coi đây là online latency tối ưu. CPU budget nhỏ và tuning hai trial không chứng minh optimum của deep learning.

{markdown(pd.DataFrame(counts))}

Full experiment huấn luyện **2 mạng candidate + 1 mạng final refit**, mỗi mạng có 221 outputs; checkpoint theo epoch không phải 221 mạng riêng. Smoke và unit fits là kiểm chứng kỹ thuật riêng, không trộn vào kết quả full. Repeated-seed và resume tests PASS không chứng minh ổn định qua nhiều seed hoặc giữa CPU/GPU. [Giới hạn tái lập PyTorch](https://docs.pytorch.org/docs/2.10/notes/randomness.html).

## Kết luận và giới hạn

**{recommendation}** Kết quả âm là phát hiện nghiên cứu hợp lệ; không tuyên bố GRU tốt hơn vì là Deep Learning. Chênh lệch Test chỉ mô tả, không đổi lựa chọn và không công bố ý nghĩa thống kê từ một seed.

1. Test lịch sử đã được xem ở các nghiên cứu trước: đây là kiểm tra hồi cứu bổ sung, không phải holdout hoàn toàn mới.
2. Weather historical dùng toàn D trong khi target cũng bắt đầu D. Không có issued-at để chứng minh khả dụng ở đầu ngày; runtime forecast có distribution shift. Không chứng nhận hiệu quả dự báo prospective từ kết quả này.
3. Nguồn endpoint/model weather gốc còn UNKNOWN; dữ liệu chủ yếu bệnh viện/TP.HCM, không có validation ngoài vùng hoặc dữ liệu mới để chứng minh tổng quát hóa tương lai. Xem [weather audit](../../weather_history_audit/REPORT.md).
4. H14 chồng lấp, context/bệnh phụ thuộc; 40 ngày coverage chưa xác định được giữ theo contract M2. Count không phải số trẻ duy nhất, incidence hay xác suất cá nhân.
5. Một seed và tối đa hai cấu hình nhỏ. Loss đa đầu ra chia sẻ tham số có thể ưu tiên bệnh có count lớn; không tự thêm reweighting hoặc tuning sau khi xem Test.

## Bằng chứng và safety

Tests/logs/provenance trong `reports/audit/`; kết quả tổng hợp tại `completion.json`, hash preservation tại `safety_closure.json`. Chỉ tạo file trong module GRU. Không sửa production, DB, .env, flags, eligibility, M2/V3/M3 hoặc benchmark Poisson; không mở/dừng app server.

**COMMIT=NO · PUSH=NO · STAGE=NO. Không triển khai GRU, không thay LightGBM.**
'''
    with output(destination).open('x', encoding='utf-8') as handle:
        handle.write(text)
    print('REPORT READY', destination, flush=True)


def plots(base, comparison, selection, delta):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    folder = EXPERIMENT / 'reports/figures'
    colors = ['#2563eb', '#0d9488', '#b47532', '#855ab6']
    labels = ['LightGBM', 'XGBoost', 'CatBoost', 'GRU']

    def save(fig, name):
        for extension in ('png', 'svg'):
            path = output(folder / f'{name}.{extension}')
            if path.exists():
                raise FileExistsError(path)
            fig.savefig(path, bbox_inches='tight')
        plt.close(fig)

    fig, axes = plt.subplots(1, 3, figsize=(13, 4), layout='constrained')
    for ax, key in zip(axes, ['NDCG@5', 'MAE', 'RMSE']):
        bars = ax.bar(labels, comparison[key], color=colors)
        ax.bar_label(bars, fmt='%.4f', padding=3)
        ax.set_title(key + (' — cao hơn tốt hơn' if key == 'NDCG@5' else ' — thấp hơn tốt hơn'))
        ax.margins(y=.2)
    fig.suptitle('Count H14 — cùng 2.772 Test context, 221 nhóm'); save(fig, 'four_model_comparison')
    fig, axes = plt.subplots(1, 2, figsize=(11, 4), layout='constrained')
    for item, color in zip(selection['all_trials'], colors[:2]):
        frame = pd.DataFrame(item['history'])
        axes[0].plot(frame.epoch, frame['validation_NDCG@5'], label=item['trial'], color=color)
        axes[0].scatter([item['best_epoch']], [item['metrics']['NDCG@5']], color=color, zorder=3)
        axes[1].plot(frame.epoch, frame['training_Poisson_NLL_without_constant'], label=item['trial'] + ' Train', color=color)
        axes[1].plot(frame.epoch, frame['validation_Poisson_NLL_without_constant'], label=item['trial'] + ' Val', color=color, ls='--')
    axes[0].set_title('Validation NDCG@5; chấm = best epoch')
    axes[1].set_title('Poisson NLL bỏ hằng; có thể âm')
    for ax in axes:
        ax.set_xlabel('Epoch'); ax.legend(fontsize=8)
    save(fig, 'GRU_learning_curves')
    fig, ax = plt.subplots(figsize=(8, 4), layout='constrained')
    ax.hist(delta.GRU_minus_LightGBM_MAE, bins=35, color=colors[-1])
    ax.axvline(0, color='#334155'); ax.set_xlabel('GRU − LightGBM MAE; âm = cải thiện')
    ax.set_ylabel('Số nhóm bệnh'); ax.set_title('Đủ 221 nhóm bệnh'); save(fig, 'per_disease_MAE_delta')
    gru = np.load(base / 'predictions/test_gru.npz', allow_pickle=False)
    light = np.load(POISSON / 'artifacts/runs/full_v1/predictions/test_lightgbm.npz', allow_pickle=False)
    ids = gru['disease_ids'].astype(str).tolist(); queries = gru['query_ids'].astype(str)
    j = ids.index('169'); mask = np.array([q.endswith('_C00') for q in queries])
    dates = pd.to_datetime([q[1:9] for q in queries[mask]])
    fig, ax = plt.subplots(figsize=(12, 4), layout='constrained')
    for values, name, color in [(gru['actual'], 'Thực tế H14', '#334155'),
                                (light['prediction'], 'LightGBM', colors[0]),
                                (gru['prediction'], 'GRU', colors[-1])]:
        ax.plot(dates, values[mask, j], label=name, color=color, alpha=.9)
    ax.set_ylabel('Lượt bệnh viện D..D+13'); ax.set_title('Ví dụ cố định: nhóm 169, cohort C00')
    ax.legend(); save(fig, 'fixed_group_timeseries')
