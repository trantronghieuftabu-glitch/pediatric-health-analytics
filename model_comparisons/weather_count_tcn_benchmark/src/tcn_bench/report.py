"""Six-algorithm comparison from saved outputs only, never further fitting."""
import numpy as np
import pandas as pd
from gru_bench.report import markdown
from .common import EXPERIMENT, GRU, LSTM, POISSON, M2, read_json, save_json, save_csv, output, run_path


def build_report(run):
    base = run_path(run)
    destination = EXPERIMENT / 'reports/TCN_COMPARISON_REPORT.md'
    if destination.exists():
        raise FileExistsError('Completed report exists; not overwriting')
    if not (base / 'test_results.json').exists():
        with output(destination).open('x', encoding='utf-8') as handle:
            handle.write('# TCN Count H14\n\nPARTIAL: full benchmark/Test chưa hoàn tất. Không công bố model thắng.\n')
        return
    result, selection = read_json(base / 'test_results.json'), read_json(base / 'selection_lock.json')
    final, recipe = read_json(base / 'final_lock.json'), read_json(base / 'recipe.json')
    selected, cfg = selection['selected'], recipe['config']
    summary, trials = pd.read_csv(base / 'comparison.csv'), pd.read_csv(base / 'validation_summary.csv')
    per = pd.read_csv(base / 'predictions/test_per_disease.csv', dtype={'disease_group_id': str})
    delta = per.rename(columns={'MAE': 'TCN_MAE', 'RMSE': 'TCN_RMSE'})
    old_tree = pd.read_csv(POISSON / 'reports/test_per_disease.csv', dtype={'disease_group_id': str})
    references = {'LightGBM': old_tree[old_tree.algorithm == 'lightgbm'],
                  'GRU': pd.read_csv(GRU / 'reports/test_per_disease.csv', dtype={'disease_group_id': str}),
                  'LSTM': pd.read_csv(LSTM / 'reports/test_per_disease.csv', dtype={'disease_group_id': str})}
    changes = {}
    for name, frame in references.items():
        delta = delta.merge(frame[['disease_group_id', 'MAE', 'RMSE']].rename(columns={
            'MAE': name + '_MAE', 'RMSE': name + '_RMSE'}), on='disease_group_id', validate='one_to_one')
        col = 'TCN_minus_' + name + '_MAE'
        delta[col] = delta.TCN_MAE - delta[name + '_MAE']
        changes[name] = {'improved': int((delta[col] < 0).sum()), 'degraded': int((delta[col] > 0).sum()), 'tied': int((delta[col] == 0).sum())}
    support = pd.read_csv(M2 / 'validation/pre_phase2_audit/disease_count_support_221.csv', dtype={'disease_group_id': str},
                          usecols=['disease_group_id', 'disease_group_name', 'descriptive_support_group'])
    delta = delta.merge(support, on='disease_group_id', validate='one_to_one')
    if len(delta) != 221:
        raise ValueError('Incomplete disease comparison')
    old_gru = pd.read_csv(GRU / 'reports/validation_trials.csv')
    old_lstm = pd.read_csv(LSTM / 'reports/validation_trials.csv')
    params = pd.DataFrame([{'width': c,
              'GRU_parameters': int(old_gru[old_gru.trial == f'gru_h{c}'].iloc[0].parameters),
              'LSTM_parameters': int(old_lstm[old_lstm.trial == f'lstm_h{c}'].iloc[0].parameters),
              'TCN_parameters': int(trials[trials.trial == f'tcn_c{c}'].iloc[0].parameters)} for c in [32, 64]])
    timing = pd.DataFrame([{'stage': t['trial'] + ' selection', 'epochs': t['epochs_ran'], 'seconds': t['seconds']}
                           for t in selection['all_trials']] + [{'stage': 'final Train+Validation refit', 'epochs': final['best_epoch'], 'seconds': final['seconds']}])
    for name, frame in [('comparison.csv', summary), ('validation_trials.csv', trials), ('test_per_disease.csv', per),
                        ('per_disease_comparison.csv', delta), ('parameters.csv', params), ('timing.csv', timing),
                        ('most_improved_vs_LightGBM.csv', delta.sort_values('TCN_minus_LightGBM_MAE').head(10)),
                        ('most_degraded_vs_LightGBM.csv', delta.sort_values('TCN_minus_LightGBM_MAE', ascending=False).head(10))]:
        save_csv(EXPERIMENT / 'reports' / name, frame)
    bands = delta.groupby('descriptive_support_group', observed=True).agg(groups=('disease_group_id', 'size'),
              TCN_MAE=('TCN_MAE', 'mean'), LightGBM_MAE=('LightGBM_MAE', 'mean'), GRU_MAE=('GRU_MAE', 'mean'), LSTM_MAE=('LSTM_MAE', 'mean'))
    save_csv(EXPERIMENT / 'reports/support_bands.csv', bands.reset_index())
    val_lgb = float(summary[summary.algorithm == 'lightgbm'].iloc[0]['Validation_NDCG@5'])
    recommendation = ('Giữ LightGBM M2: TCN chưa vượt NDCG@5 trên Validation trong ngân sách này.'
                      if selected['metrics']['NDCG@5'] <= val_lgb else
                      'TCN vượt LightGBM trên Validation của thí nghiệm này; chưa đủ external/prospective evidence để thay production. Giữ nguyên hệ thống đang chạy.')
    save_json(EXPERIMENT / 'reports/comparison.json', {'status': 'PASS_WITH_FINDINGS', 'selected_trial': selected['trial'],
              'recommendation_by_Validation': recommendation, 'summary': result['comparison'], 'per_disease_changes': changes,
              'historical_Test_previously_seen': True, 'selection_changed_after_Test': False, 'production_integration': False})
    plots(base, summary, selection, delta)
    runs = []
    for path in sorted((EXPERIMENT / 'artifacts/runs').glob('*/final_lock.json')):
        item = read_json(path)
        runs.append({'run': path.parent.name, 'scope': item['scope'], 'candidate_networks': 2,
                     'refit_networks': 1, 'epoch_checkpoints': len(list(path.parent.rglob('epoch_*.pt')))})
    differences = '\n'.join(f"- So với {name}: giảm MAE {v['improved']} nhóm, tăng {v['degraded']}, hòa {v['tied']}." for name, v in changes.items())
    caps = ', '.join(t['trial'] for t in selection['all_trials'] if t['epochs_ran'] == cfg['max_epochs']) or 'không có'
    text = f'''# TCN Weather AI Count H14 — benchmark hồi cứu

Ngày **07/11/2026**. **PASS_WITH_FINDINGS**. Chỉ nghiên cứu offline; không thay LightGBM M2 production.

## TCN là gì?

TCN dùng tích chập theo trục thời gian thay vì cập nhật trạng thái ẩn tuần tự như GRU/LSTM. Dilation mở rộng khoảng ngày nhìn lại; causal convolution chỉ dùng vị trí hiện tại và quá khứ. Khái niệm tham khảo [Bai, Kolter, Koltun (2018)](https://arxiv.org/abs/1803.01271); mạng nhỏ ở đây không sao chép đầy đủ residual/weight-normalized architecture của bài báo và không kế thừa claim chất lượng của họ.

Đây là **một mạng multi-output với 221 expected counts**, còn ba thuật toán cây dùng 221 model độc lập mỗi thuật toán. Count H14 D..D+13 không phải xác suất cá nhân, số trẻ duy nhất hoặc incidence cộng đồng.

## Dataset và tái sử dụng

Import read-only SequenceDataset/make_windows/SequencePartition từ GRU, preprocessing từ LSTM (tham chiếu nguyên scaler GRU Train-only). Không tạo daily weather, labels, split hay normalization mới. Cùng raw M2, canonical IDs và thứ tự, sáu ý nghĩa static tại D, Weather Code Numerical.

| Split | Context | Weather | Target |
|---|---:|---|---|
| Train | 12864 | [12864,7,13] | [12864,221] |
| Validation | 2748 | [2748,7,13] | [2748,221] |
| Test | 2772 | [2772,7,13] | [2772,221] |

Chuỗi thật **D−6..D**, không reshape giả 45 features. Thứ tự 13 daily features và static, split membership paths/hashes, source hashes và dimensions có trong `data/shared/manifest.json` cùng manifest nguồn. Temporal purge 13 ngày và sparse-positive/missing-valid-pair=0 giữ nguyên. **40 ngày coverage bệnh viện chưa xác định** không được chứng nhận là zero thật. Không parse/copy workbook bệnh nhân; snapshot có thể hash file như byte.

Scaler/mappings và mean target khởi tạo bias lấy nguyên trạng từ **12.864 Train context của GRU**. Kiểm tra membership/hash và recompute Train statistics trong unit tests. Không fit preprocessing bằng Validation/Test hoặc Train+Validation khi refit. TCN, GRU và LSTM có cùng thông tin/biểu diễn; so với cây vẫn khác sequence/aggregate và chia sẻ tham số.

## Kiến trúc thực tế và tính causal

`[B,7,13] → transpose [B,13,7] → left-pad2 → Conv1d(13,C,k3,d1) → ReLU → left-pad4 → Conv1d(C,C,k3,d2) → ReLU → lấy vị trí D`.

Hai cấu hình **tcn_c32/tcn_c64**, không residual, không pooling thời gian, không BatchNorm/normalization trộn timestep, không Attention/Transformer/ensemble. Độ dài chuỗi giữ nguyên ở từng lớp. Receptive field **1+(3−1)×1+(3−1)×2=7**; vị trí D dùng đúng bảy ngày thực, không cần giá trị padding trước D−6. Kiểm thử gradient support xác nhận đúng bảy timestep và zero gradient ngoài vùng; thay future timestep không đổi prefix output cả train/eval mode.

PyTorch Conv1d nhận [N,C,L]; code dùng transpose, không reshape làm lệch feature/ngày. F.pad chỉ `(past,0)`, Conv1d padding=0. [Conv1d docs](https://docs.pytorch.org/docs/2.10/generated/torch.nn.Conv1d.html), [pad docs](https://docs.pytorch.org/docs/2.10/generated/torch.nn.functional.pad.html).

Static/head được tái sử dụng từ CountGRU: embeddings 4/2/2 + 3 numeric → dense16; ghép C channels tại D → dense64/ReLU/dropout0,1 → 221 **Softplus+1e−6** means. Initializer cha tạo GRU tạm rồi được thay trước optimizer/fit; không còn GRU/LSTM trong mạng huấn luyện, không nạp learned weights cũ. Static/head initial weights khớp cùng seed/width; temporal convolution có khởi tạo riêng.

{markdown(params)}

Đây là cùng width/budget, không equal-parameter hay equal-compute. Không suy ra kiến trúc nào tối ưu phổ quát từ khác biệt này.

## Training, selection và refit

Import nguyên các hàm shared `train_epoch`, `tensor_data`, `validate_training_parts`, `better`, seed/loss/predict/checkpoint reader và evaluator. Outer session/checkpoint storage và Test gate là TCN-local vì workflow cũ gắn model/path riêng; không sửa hoặc monkeypatch globals benchmark cũ, không copy toàn bộ project.

Seed42, CPU tối đa4 threads, AdamW lr0,001, weight decay0,0001, batch256, clip1,0, max100 epoch, patience12. Loss Poisson NLL `log_input=False/full=False` bỏ hằng log(y!), có thể âm; khác mean Poisson deviance. Epoch/config chọn bằng Validation NDCG@5, tolerance1e−6 và MAE tie-break như GRU/LSTM. Hai cấu hình được chốt trước Test.

Sau khóa lựa chọn, fresh model seed42 refit Train+Validation đúng best epoch, không early stopping lại; preprocessing vẫn Train-only. Checkpoint mỗi epoch dùng tên mới, chứa model/optimizer/RNG/history; controlled-interruption test so toàn bộ weights và RNG với chạy liên tục. Không ghi đè artifact cũ. Runtime `{recipe['versions']}`.

Khác biệt đã khai báo trước Test: encoder hai Conv/ReLU, receptive field7, và quản lý session/storage riêng. Không đổi dữ liệu, loss, evaluator hoặc optimizer hyperparameters.

## Validation — dùng để chọn

{markdown(trials[['trial', 'parameters', 'best_epoch', 'epochs_ran', 'NDCG@5', 'MAE', 'seconds']])}

Chọn **{selected['trial']}**, best epoch **{selected['best_epoch']}** trước Test. Candidate chạm cap100: **{caps}**; không tự kéo dài budget sau Test hoặc gọi đó là hội tụ tối ưu. Validation là model Train-only, không dùng điểm in-sample sau refit làm holdout.

## Test — hồi cứu bổ sung

Evaluator giữ linear gain actual count, discount log2, stable canonical tie order; all-zero loại khỏi NDCG/Recall, Precision tính cả all-zero, count errors tính mọi query×disease pair. Chỉ mở Test sau final refit. Không tuning/đổi seed/config sau Test.

{markdown(summary[['algorithm', 'Validation_NDCG@5', 'NDCG@5', 'MAE', 'RMSE', 'Precision@5', 'Recall@5', 'Mean_Poisson_Deviance']])}

Actual labels, query/disease IDs và metrics tính lại từ **năm archive cũ đều khớp**. Không retrain năm thuật toán trước. Test có {result['metrics']['valid_ranking_queries']} query ranking hợp lệ và {result['metrics']['zero_relevance_queries']} all-zero. Test lịch sử đã được xem nhiều lần: đây không phải holdout mới hoặc bằng chứng tổng quát hóa tương lai.

Normalized NPZ/CSV.gz trong `artifacts/runs/{run}/predictions/` có query_id, disease_group_id, actual_count_h14, predicted_count_h14, model, split; mỗi thuật toán có 2.772×221 pair. CSV/JSON/figures trong reports phục vụ luận văn, không có dữ liệu nhận dạng bệnh nhi.

## Theo 221 nhóm bệnh, chi phí và checkpoint

{differences}

Xem đủ 221 nhóm trong `per_disease_comparison.csv`, support bands, danh sách tăng/giảm; không chỉ chọn nhóm tốt. Time-series giữ cố định nhóm169/cohortC00 như các benchmark trước, không chọn theo sai số TCN. Số nhóm giảm MAE không thay thế chỉ số chính NDCG@5.

{markdown(timing)}

Timer selection gồm train và Validation inference/evaluator, chưa gồm ghi checkpoint; refit timer là training. Test load+inference {result['inference_seconds_including_load']:.6f} giây cho toàn bộ context, không phải online latency tối ưu.

{markdown(pd.DataFrame(runs))}

Full có **2 candidate networks +1 final refit network**, mỗi mạng 221 outputs. Checkpoint mỗi epoch là trạng thái của những mạng đó, không phải mạng độc lập. Smoke/unit fits là technical validation riêng; một seed chỉ chứng minh repeatability trong môi trường đã dùng, không phải multi-seed robustness.

## Kết luận và giới hạn

**{recommendation}** Kết quả thấp hơn cây vẫn là phát hiện hợp lệ. Không train thêm tùy tiện để vượt Test và không triển khai model mới.

1. **Causal convolution không đồng nghĩa prospective forecast**: historical weather gồm toàn D, target cũng bắt đầu D, không có issued-at chứng minh khả dụng đầu ngày. Runtime forecast có distribution shift; không khẳng định hiệu quả thực tế đầu D.
2. Endpoint/model historical gốc còn UNKNOWN. Dữ liệu chủ yếu bệnh viện/TP.HCM; chưa có external validation ngoài vùng hoặc dữ liệu mới để chứng minh tổng quát hóa.
3. Giữ 40 ngày coverage chưa rõ, H14 windows chồng lấp, context/bệnh phụ thuộc. Không tự sửa labels/zero policy.
4. Một seed, hai cấu hình nhỏ, khác số tham số và cấu trúc encoder. TCN/GRU/LSTM chia sẻ 221 outputs, cây là model riêng từng bệnh. Không có claim ý nghĩa thống kê chỉ từ một lần chạy.
5. Test đã dùng trong các nghiên cứu trước; loss đa đầu ra không reweight có thể ưu tiên bệnh count lớn. Đây là so sánh hồi cứu có giới hạn, không chứng nhận xác suất bệnh cá nhân.

## Evidence và safety closure

Tests/logs/manifest/hash checks trong `reports/audit/`; tổng hợp `completion.json`, preservation `safety_closure.json`. Chỉ ghi file trong module TCN. Không sửa production, DB/.env, flags/eligibility, M2/M3/V3, Poisson/GRU/LSTM, raw data. Không mở/dừng app server.

**COMMIT=NO · PUSH=NO · STAGE=NO. Dừng sau benchmark TCN.**
'''
    with output(destination).open('x', encoding='utf-8') as handle:
        handle.write(text)
    print('REPORT READY', destination, flush=True)


def plots(base, summary, selection, delta):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    colors = ['#2563eb', '#0d9488', '#b47532', '#855ab6', '#c25474', '#427f44']
    names = ['LightGBM', 'XGBoost', 'CatBoost', 'GRU', 'LSTM', 'TCN']
    def save(fig, name):
        for ext in ('png', 'svg'):
            path = output(EXPERIMENT / f'reports/figures/{name}.{ext}')
            if path.exists():
                raise FileExistsError(path)
            fig.savefig(path, bbox_inches='tight')
        plt.close(fig)
    fig, axes = plt.subplots(1, 3, figsize=(15, 4), layout='constrained')
    for ax, key in zip(axes, ['NDCG@5', 'MAE', 'RMSE']):
        bars = ax.bar(names, summary[key], color=colors)
        ax.bar_label(bars, fmt='%.4f', padding=3)
        ax.tick_params(axis='x', labelrotation=35)
        ax.set_title(key + (' — cao hơn tốt hơn' if key == 'NDCG@5' else ' — thấp hơn tốt hơn'))
        ax.margins(y=.2)
    fig.suptitle('Sáu thuật toán Count H14 — cùng Test context/nhãn/IDs'); save(fig, 'six_algorithm_comparison')
    fig, axes = plt.subplots(1, 2, figsize=(11, 4), layout='constrained')
    for trial, color in zip(selection['all_trials'], [colors[1], colors[5]]):
        f = pd.DataFrame(trial['history'])
        axes[0].plot(f.epoch, f.Validation_NDCG, label=trial['trial'], color=color)
        axes[0].scatter([trial['best_epoch']], [trial['metrics']['NDCG@5']], color=color)
        axes[1].plot(f.epoch, f.Train_Poisson_NLL_without_constant, label=trial['trial'] + ' Train', color=color)
        axes[1].plot(f.epoch, f.Validation_Poisson_NLL_without_constant, label=trial['trial'] + ' Val', color=color, ls='--')
    axes[0].set_title('Validation NDCG@5; chấm = best epoch'); axes[1].set_title('Poisson NLL bỏ hằng')
    for ax in axes:
        ax.set_xlabel('Epoch'); ax.legend(fontsize=8)
    save(fig, 'TCN_learning_curves')
    fig, axes = plt.subplots(1, 3, figsize=(13, 4), layout='constrained')
    for ax, name, color in zip(axes, ['LightGBM', 'GRU', 'LSTM'], [colors[0], colors[3], colors[4]]):
        ax.hist(delta['TCN_minus_' + name + '_MAE'], bins=35, color=color)
        ax.axvline(0, color='#334155'); ax.set_title('TCN − ' + name + ' MAE')
        ax.set_xlabel('Âm = cải thiện'); ax.set_ylabel('Số nhóm bệnh')
    save(fig, 'per_disease_MAE_delta')
    tcn = np.load(base / 'predictions/test_tcn.npz', allow_pickle=False)
    lgb = np.load(POISSON / 'artifacts/runs/full_v1/predictions/test_lightgbm.npz', allow_pickle=False)
    q = tcn['query_ids'].astype(str); j = tcn['disease_ids'].astype(str).tolist().index('169')
    mask = np.array([x.endswith('_C00') for x in q]); dates = pd.to_datetime([x[1:9] for x in q[mask]])
    fig, ax = plt.subplots(figsize=(12, 4), layout='constrained')
    for values, name, color in [(tcn['actual'], 'Thực tế H14', '#334155'), (lgb['prediction'], 'LightGBM', colors[0]), (tcn['prediction'], 'TCN', colors[5])]:
        ax.plot(dates, values[mask, j], label=name, color=color, alpha=.9)
    ax.set_ylabel('Lượt D..D+13'); ax.set_title('Ví dụ cố định: nhóm 169/cohort C00'); ax.legend()
    save(fig, 'fixed_group_timeseries')
