"""Vietnamese report from saved results; no training or new Test selection."""
import numpy as np
import pandas as pd
from gru_bench.report import markdown
from .common import EXPERIMENT, GRU, POISSON, M2, read_json, save_json, save_csv, output, run_path


def build_report(run):
    base = run_path(run)
    destination = EXPERIMENT / 'reports/LSTM_COMPARISON_REPORT.md'
    if destination.exists():
        raise FileExistsError('Report exists; not overwriting')
    if not (base / 'test_results.json').exists():
        with output(destination).open('x', encoding='utf-8') as handle:
            handle.write('# LSTM Weather Count\n\nPARTIAL: full experiment/Test chưa hoàn tất. Không công bố model thắng.\n')
        return
    result = read_json(base / 'test_results.json')
    selection = read_json(base / 'selection_lock.json')
    selected = selection['selected']
    final = read_json(base / 'final_lock.json')
    recipe = read_json(base / 'recipe.json')
    manifest = read_json(EXPERIMENT / 'data/shared/manifest.json')
    summary = pd.read_csv(base / 'comparison.csv')
    trials = pd.read_csv(base / 'validation_summary.csv')
    per = pd.read_csv(base / 'predictions/test_per_disease.csv', dtype={'disease_group_id': str})
    gru_per = pd.read_csv(GRU / 'reports/test_per_disease.csv', dtype={'disease_group_id': str})
    lgb_per = pd.read_csv(POISSON / 'reports/test_per_disease.csv', dtype={'disease_group_id': str})
    lgb_per = lgb_per[lgb_per.algorithm == 'lightgbm']
    delta = per.rename(columns={'MAE': 'LSTM_MAE', 'RMSE': 'LSTM_RMSE'})
    improvement = {}
    for name, reference in [('GRU', gru_per), ('LightGBM', lgb_per)]:
        delta = delta.merge(reference[['disease_group_id', 'MAE', 'RMSE']].rename(columns={
            'MAE': name + '_MAE', 'RMSE': name + '_RMSE'}), on='disease_group_id', validate='one_to_one')
        col = 'LSTM_minus_' + name + '_MAE'
        delta[col] = delta.LSTM_MAE - delta[name + '_MAE']
        improvement[name] = {'improved': int((delta[col] < 0).sum()), 'degraded': int((delta[col] > 0).sum()),
                             'tied': int((delta[col] == 0).sum())}
    support = pd.read_csv(M2 / 'validation/pre_phase2_audit/disease_count_support_221.csv',
                          dtype={'disease_group_id': str}, usecols=['disease_group_id', 'disease_group_name', 'descriptive_support_group'])
    delta = delta.merge(support, on='disease_group_id', validate='one_to_one')
    if len(delta) != 221:
        raise ValueError('Missing per-disease comparison')
    old_trials = pd.read_csv(GRU / 'reports/validation_trials.csv')
    parameters = pd.DataFrame([
        {'hidden_size': h, 'GRU_parameters': int(old_trials[old_trials.trial == f'gru_h{h}'].iloc[0].parameters),
         'LSTM_parameters': int(trials[trials.trial == f'lstm_h{h}'].iloc[0].parameters)} for h in [32, 64]])
    parameters['additional_LSTM_parameters'] = parameters.LSTM_parameters - parameters.GRU_parameters
    timing = pd.DataFrame([{'stage': r['trial'] + ' selection', 'epochs': r['epochs_ran'], 'seconds': r['seconds']}
                           for r in selection['all_trials']] + [{'stage': 'final Train+Validation refit', 'epochs': final['best_epoch'], 'seconds': final['seconds']}])
    for name, frame in [('comparison.csv', summary), ('validation_trials.csv', trials), ('test_per_disease.csv', per),
                        ('per_disease_comparison.csv', delta), ('parameter_comparison.csv', parameters), ('timing.csv', timing),
                        ('most_improved_vs_LightGBM.csv', delta.sort_values('LSTM_minus_LightGBM_MAE').head(10)),
                        ('most_degraded_vs_LightGBM.csv', delta.sort_values('LSTM_minus_LightGBM_MAE', ascending=False).head(10))]:
        save_csv(EXPERIMENT / 'reports' / name, frame)
    grouped = delta.groupby('descriptive_support_group', observed=True).agg(
        groups=('disease_group_id', 'size'), LSTM_MAE=('LSTM_MAE', 'mean'), GRU_MAE=('GRU_MAE', 'mean'), LightGBM_MAE=('LightGBM_MAE', 'mean'))
    save_csv(EXPERIMENT / 'reports/support_bands.csv', grouped.reset_index())
    val_lgb = float(summary[summary.algorithm == 'lightgbm'].iloc[0]['Validation_NDCG@5'])
    recommendation = ('Giữ LightGBM M2: LSTM chưa vượt chỉ số chính trên Validation trong ngân sách đã khai báo.'
                      if selected['metrics']['NDCG@5'] <= val_lgb else
                      'LSTM vượt LightGBM trên Validation của thí nghiệm này, nhưng chưa đủ external/prospective validation để thay production; giữ nguyên M2 đang chạy.')
    save_json(EXPERIMENT / 'reports/comparison.json', {'status': 'PASS_WITH_FINDINGS', 'selected_trial': selected['trial'],
              'recommendation_by_Validation': recommendation, 'summary': result['comparison'], 'improvement_counts': improvement,
              'historical_Test_previously_seen': True, 'selection_changed_after_Test': False, 'production_integration': False})
    plots(base, summary, selection, delta)
    runs = []
    for path in sorted((EXPERIMENT / 'artifacts/runs').glob('*/final_lock.json')):
        item = read_json(path)
        runs.append({'run': path.parent.name, 'scope': item['scope'], 'candidate_networks': 2,
                     'refit_networks': 1, 'epoch_checkpoints': len(list(path.parent.rglob('epoch_*.pt')))})
    text = f'''# LSTM Weather AI Count H14 — benchmark hồi cứu

Ngày **07/11/2026**. **PASS_WITH_FINDINGS**. Chỉ nghiên cứu offline, không thay M2 production.

## LSTM và GRU

LSTM đọc chuỗi theo thứ tự thời gian, giữ hidden state h và cell state c. Các cổng input/forget/output điều khiển thông tin vào, giữ lại và đưa ra. GRU dùng trạng thái ẩn với cổng reset/update; cả hai là mạng hồi quy, không tự bảo đảm tốt hơn cây. Thí nghiệm dùng h cuối để dự đoán, không nhầm c cuối với h. [LSTM PyTorch 2.10](https://docs.pytorch.org/docs/2.10/generated/torch.nn.LSTM.html), [GRU](https://docs.pytorch.org/docs/2.10/generated/torch.nn.GRU.html).

Đây là **một mạng multi-output với 221 đầu ra**, khác 221 model độc lập/thuật toán cây. Không Attention, Transformer, ensemble hoặc history encounters.

## Dữ liệu và tái sử dụng thật sự

Import read-only `gru_bench.dataset.SequenceDataset`, `make_windows`, `SequencePartition`, `TrainPreprocessor`. Không tái tạo weather, labels hoặc split. Train/Validation dùng trực tiếp loader GRU; Test có gate LSTM riêng rồi gọi canonical M2 loader, dùng chính hàm window/static của GRU. Không sửa globals hoặc khóa của benchmark cũ.

| Split | Context | Weather | Target |
|---|---:|---|---|
| Train | 12864 | [12864,7,13] | [12864,221] |
| Validation | 2748 | [2748,7,13] | [2748,221] |
| Test | 2772 | [2772,7,13] | [2772,221] |

Chuỗi **D−6..D**, cũ → mới. 13 daily features: `{', '.join(manifest['daily_feature_order'])}`. Static tại D: tuổi, giới, tháng, mùa, sin/cos thời điểm trong năm. Không weather D+1..D+13, không reshape giả 45 features thành chuỗi.

Tái sử dụng nguyên trạng **scaler và mappings đã fit trên 12.864 Train context của GRU**; hash kiểm tra và đối chiếu lại mean/scale/membership trong tests. Không fit preprocessing mới hoặc dùng Validation/Test để fit, kể cả lúc refit Train+Validation. Manifest mới chỉ tham chiếu artifacts nguồn bằng hash, không copy raw bệnh nhân.

Canonical 221 IDs/thứ tự, query IDs, target count **D..D+13**, temporal split và purge **13 ngày** giống M2/GRU. Giữ sparse-positive/missing-valid-pair=0 và **40 ngày coverage bệnh viện chưa xác định**; không gọi đó là zero thật đã xác minh. LSTM và GRU dùng cùng thông tin và biểu diễn. So với cây, vẫn khác biểu diễn daily sequence/aggregate và chia sẻ tham số; không quy mọi chênh lệch giữa RNN/cây cho riêng thuật toán.

## Kiến trúc và protocol

`CountLSTM` tái sử dụng backbone static/head/Softplus/Train-mean bias của `CountGRU`, chỉ thay encoder chuỗi bằng **nn.LSTM một tầng, một chiều**, hidden 32/64, không projection. Adapter lấy h từ `(h,c)` để giữ interface của backbone. GRU tạm được tạo khi gọi initializer cha rồi thay thế trước optimizer/fit; **không còn layer GRU trong mạng huấn luyện**. Với cùng seed và hidden size, khởi tạo embeddings/static/head khớp GRU; encoder LSTM có khởi tạo riêng theo seed. Không nạp weights đã học của GRU.

Static embeddings 4/2/2 + 3 numeric → dense 16; ghép hidden → dense 64/ReLU/dropout 0,1 → 221 **Softplus+1e−6** expected counts. Bias từ Train mean, floor 0,001. Output không phải raw log-score hoặc xác suất cá nhân.

{markdown(parameters)}

LSTM có nhiều tham số hơn GRU tại cùng hidden size; đây không phải so sánh parameter-matched. Tham số ngoài encoder giữ cùng kiến trúc.

Import **nguyên hàm GRU** `train_epoch`, `tensor_data`, `validate_training_parts`, `better`, `seed_everything`, `poisson_loss`, `predict`, `load_checkpoint`. Engine mới gộp selection/final stage và sở hữu đường dẫn/checkpoint LSTM riêng; không copy toàn bộ pipeline GRU, không sửa module cũ.

Hyperparameters kế thừa trực tiếp config GRU: seed 42, CPU 4 threads, AdamW lr 0,001, weight decay 0,0001, batch 256, gradient clip 1,0, max 100 epoch, patience 12. Poisson NLL `log_input=False`, bỏ hằng log(y!), có thể âm; không nhầm với deviance. Early stopping bằng Validation NDCG@5 (tolerance 1e−6; hòa xét MAE). Hai hidden sizes được khai báo trước. Refit mạng mới seed 42 trên Train+Validation đúng best epoch đã khóa, không early stopping lại, scaler vẫn Train-only.

Khác biệt protocol so với GRU: encoder và bộ quản lý stage/storage riêng; data, preprocessing, evaluator, optimizer update, stopping rule, budgets và seed giữ nguyên. LSTM CPU có thể dùng kernel khác GRU; không so thời gian như benchmark latency đã tối ưu. Runtime: `{recipe['versions']}`.

## Validation — dùng để chọn

{markdown(trials[['trial', 'parameters', 'best_epoch', 'epochs_ran', 'NDCG@5', 'MAE', 'seconds']])}

Chọn **{selected['trial']}**, best epoch **{selected['best_epoch']}**, trước Test. Validation là model Train-only, không lấy điểm in-sample sau refit để gọi là holdout. Curve NLL/MAE có thể chọn epoch khác; thí nghiệm giữ đúng NDCG@5 là tiêu chí chính đã khai báo.

## Test — hồi cứu bổ sung

Import evaluator `gru_bench.evaluation.evaluate` → `poisson_bench.evaluation.metrics.evaluate`. Gain tuyến tính actual H14 count, discount log2, stable canonical tie order. Query all-zero bỏ khỏi NDCG/Recall và đếm riêng; Precision tính cả all-zero. MAE/RMSE/deviance tính mọi pair. Không viết evaluator khác cho LSTM.

{markdown(summary[['algorithm', 'Validation_NDCG@5', 'NDCG@5', 'MAE', 'RMSE', 'Precision@5', 'Recall@5', 'Mean_Poisson_Deviance']])}

Actual labels, query/disease IDs và metrics tính lại từ **bốn archive cũ đều khớp**. Không retrain model cũ. LSTM Test chỉ mở sau final refit; không đổi kiến trúc/seed/config sau Test. Đây là Test lịch sử đã được xem trong các nghiên cứu trước, không phải holdout hoàn toàn mới.

Normalized predictions NPZ/CSV.gz tại `artifacts/runs/{run}/predictions/`: query_id, disease_group_id, actual_count_h14, predicted_count_h14, model, split. Mỗi thuật toán có 2.772×221 pair; 2.310 query có ranking relevance, 462 all-zero.

## Theo nhóm bệnh, thời gian và checkpoint

So với LightGBM: LSTM giảm MAE ở {improvement['LightGBM']['improved']} nhóm, tăng ở {improvement['LightGBM']['degraded']}, hòa {improvement['LightGBM']['tied']}. So với GRU: giảm {improvement['GRU']['improved']}, tăng {improvement['GRU']['degraded']}, hòa {improvement['GRU']['tied']}. Xem đủ 221 nhóm trong `per_disease_comparison.csv`, support bands và danh sách tăng/giảm; không chỉ báo nhóm tốt. Ví dụ plot giữ cố định nhóm 169/cohort C00 như benchmark trước.

{markdown(timing)}

Timer selection gồm train+Validation inference/evaluator, chưa gồm ghi checkpoint; final timer đo training. Test load+inference {result['inference_seconds_including_load']:.6f} giây cho toàn bộ context, không phải online latency tối ưu.

{markdown(pd.DataFrame(runs))}

Full có **2 candidate networks +1 final refit network**, mỗi mạng 221 outputs. Epoch checkpoints là các trạng thái của những mạng đó, không phải model độc lập mới. Resume kiểm tra recipe/source/config và khôi phục model, optimizer, RNG, epoch-seeded shuffle. Test có controlled interruption rồi so toàn bộ weights ở epoch cuối với chạy liên tục; không ghi đè checkpoint cũ. Chỉ một seed; same-seed repeatability không chứng minh ổn định giữa seed/platform.

## Kết luận và giới hạn

**{recommendation}** Kết quả thấp hơn LightGBM vẫn là phát hiện hợp lệ. Không tuyên bố deep learning tốt hơn vì tên kiến trúc, không tuning tiếp theo Test và không triển khai LSTM.

1. Một seed, hai cấu hình nhỏ, không equal-parameter budget; không kết luận LSTM/GRU luôn tốt hoặc kém hơn trong mọi bài toán.
2. Historical weather chứa trọn D còn target cũng bắt đầu D. Không có issued-at để chứng nhận khả dụng đầu ngày; forecast runtime có distribution shift. Không khẳng định hiệu quả dự báo thực tế đầu D.
3. Nguồn endpoint/model weather lịch sử còn UNKNOWN, miền dữ liệu chủ yếu bệnh viện/TP.HCM; chưa có dữ liệu mới hoặc external validation ngoài vùng.
4. H14 chồng lấp, context/bệnh phụ thuộc, 40 ngày coverage chưa xác định giữ nguyên. Count không phải xác suất cá nhân, số trẻ duy nhất hoặc incidence cộng đồng.
5. Test lịch sử đã dùng; chênh lệch mô tả không tự tạo ý nghĩa thống kê. Mạng chia sẻ đầu ra và Poisson loss không reweight có thể ưu tiên các bệnh count lớn.

## Evidence và safety

Tests/logs/hash audit trong `reports/audit/`, tổng hợp `completion.json`, preservation `safety_closure.json`; exact environment freeze có trong audit. Chỉ tạo file trong module LSTM. Không sửa production/DB/.env, M2/M3/V3, GRU/Poisson, raw data, flags hoặc eligibility; không mở/dừng app server.

**COMMIT=NO · PUSH=NO · STAGE=NO. Dừng sau benchmark LSTM.**
'''
    with output(destination).open('x', encoding='utf-8') as handle:
        handle.write(text)
    print('REPORT READY', destination, flush=True)


def plots(base, summary, selection, delta):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    colors = ['#2563eb', '#0d9488', '#b47532', '#855ab6', '#c25474']
    labels = ['LightGBM', 'XGBoost', 'CatBoost', 'GRU', 'LSTM']
    def save(fig, name):
        for ext in ('png', 'svg'):
            path = output(EXPERIMENT / f'reports/figures/{name}.{ext}')
            if path.exists():
                raise FileExistsError(path)
            fig.savefig(path, bbox_inches='tight')
        plt.close(fig)
    fig, axes = plt.subplots(1, 3, figsize=(14, 4), layout='constrained')
    for ax, key in zip(axes, ['NDCG@5', 'MAE', 'RMSE']):
        bars = ax.bar(labels, summary[key], color=colors)
        ax.bar_label(bars, fmt='%.4f', padding=3)
        ax.tick_params(axis='x', labelrotation=30)
        ax.set_title(key + (' — cao hơn tốt hơn' if key == 'NDCG@5' else ' — thấp hơn tốt hơn'))
        ax.margins(y=.2)
    fig.suptitle('Năm thuật toán Count H14 — cùng Test context/nhãn/IDs'); save(fig, 'five_algorithm_comparison')
    fig, axes = plt.subplots(1, 2, figsize=(11, 4), layout='constrained')
    for trial, color in zip(selection['all_trials'], colors[3:]):
        frame = pd.DataFrame(trial['history'])
        axes[0].plot(frame.epoch, frame.validation_NDCG, label=trial['trial'], color=color)
        axes[0].scatter([trial['best_epoch']], [trial['metrics']['NDCG@5']], color=color)
        axes[1].plot(frame.epoch, frame.training_Poisson_NLL_without_constant, label=trial['trial'] + ' Train', color=color)
        axes[1].plot(frame.epoch, frame.validation_Poisson_NLL_without_constant, label=trial['trial'] + ' Val', color=color, ls='--')
    axes[0].set_title('Validation NDCG@5; chấm = best epoch')
    axes[1].set_title('Poisson NLL bỏ hằng')
    for ax in axes:
        ax.set_xlabel('Epoch'); ax.legend(fontsize=8)
    save(fig, 'LSTM_learning_curves')
    fig, axes = plt.subplots(1, 2, figsize=(11, 4), layout='constrained')
    for ax, name, color in zip(axes, ['LightGBM', 'GRU'], [colors[4], colors[3]]):
        ax.hist(delta['LSTM_minus_' + name + '_MAE'], bins=35, color=color)
        ax.axvline(0, color='#334155'); ax.set_title('LSTM − ' + name + ' MAE')
        ax.set_xlabel('Âm = cải thiện'); ax.set_ylabel('Số nhóm bệnh')
    save(fig, 'per_disease_MAE_delta')
    lstm = np.load(base / 'predictions/test_lstm.npz', allow_pickle=False)
    gru = np.load(GRU / 'artifacts/runs/full_v1/predictions/test_gru.npz', allow_pickle=False)
    lgb = np.load(POISSON / 'artifacts/runs/full_v1/predictions/test_lightgbm.npz', allow_pickle=False)
    q = lstm['query_ids'].astype(str); j = lstm['disease_ids'].astype(str).tolist().index('169')
    mask = np.array([x.endswith('_C00') for x in q]); dates = pd.to_datetime([x[1:9] for x in q[mask]])
    fig, ax = plt.subplots(figsize=(12, 4), layout='constrained')
    for matrix, name, color in [(lstm['actual'], 'Thực tế H14', '#334155'), (lgb['prediction'], 'LightGBM', colors[0]),
                                 (gru['prediction'], 'GRU', colors[3]), (lstm['prediction'], 'LSTM', colors[4])]:
        ax.plot(dates, matrix[mask, j], label=name, color=color, alpha=.85)
    ax.set_ylabel('Số lượt D..D+13'); ax.set_title('Ví dụ cố định: nhóm 169/cohort C00')
    ax.legend(); save(fig, 'fixed_group_timeseries')
