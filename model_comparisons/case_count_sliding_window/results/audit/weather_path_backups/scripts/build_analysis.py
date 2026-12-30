"""Vietnamese analysis notebooks and figures from actual saved results."""
from common import *

def run():
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    import nbformat as nb
    summary=pd.read_csv(EXP/'results/metrics/summary.csv')
    plt.rcParams.update({'font.family':'DejaVu Sans','axes.spines.top':False,'axes.spines.right':False,'figure.dpi':140})
    colors=['#94a3b8','#3b82f6','#0f766e']
    for family in ['v3','count']:
        test=summary[(summary.family==family)&(summary.partition=='test')].set_index('variant')
        keys=['F1','ROC_AUC','Average_Precision','NDCG@5'] if family=='v3' else ['MAE','RMSE','Mean_Poisson_Deviance','NDCG@5']
        fig,axes=plt.subplots(1,4,figsize=(15,4.5),layout='constrained')
        for ax,key in zip(axes,keys):
            values=[test.loc[k,key] for k in ['original','numerical','categorical']]
            bars=ax.bar(['Gốc','Numerical\nđối chứng','Categorical'],values,color=colors,width=.65)
            ax.bar_label(bars,fmt='%.4f',padding=3,fontsize=8);ax.set_title(key);ax.margins(y=.2);ax.tick_params(axis='x',labelsize=8)
        fig.suptitle(('V3 Binary' if family=='v3' else 'Count V2 Poisson')+' — cùng 221 nhóm, Test lịch sử đã tái sử dụng',fontsize=13)
        for ext in ['png','svg']:fig.savefig(EXP/f'results/figures/{family}_comparison.{ext}')
        plt.close(fig)
    audit=read_json(EXP/'results/audit/weather_code_audit.json')
    codes=sorted(set(code for s in audit['weather_by_split'].values() for code in s['values']))
    fig,ax=plt.subplots(figsize=(10,4),layout='constrained')
    x=np.arange(len(codes));width=.25
    for i,(split,part) in enumerate(audit['weather_by_split'].items()):
        ax.bar(x+(i-1)*width,[part['counts'].get(str(int(c)),0) for c in codes],width,label=split)
    ax.set_xticks(x,[str(int(c)) for c in codes]);ax.set_yscale('symlog',linthresh=10);ax.set_xlabel('Mã thời tiết gốc');ax.set_ylabel('Số query (symlog)');ax.legend();ax.set_title('Weather Code theo split — mã 63 chưa xuất hiện trong Train')
    for ext in ['png','svg']:fig.savefig(EXP/f'results/figures/weather_code_splits.{ext}')
    plt.close(fig)
    boot="""from pathlib import Path
import json
import pandas as pd
from IPython.display import display, Image, Markdown
here = Path.cwd().resolve()
EXP = next((p if p.name == 'weather_code_experiment' else p / 'weather_code_experiment') for p in [here, *here.parents] if (p if p.name == 'weather_code_experiment' else p / 'weather_code_experiment').joinpath('results/metrics/summary.csv').exists())
audit = json.loads((EXP/'results/audit/weather_code_audit.json').read_text(encoding='utf-8'))
summary = pd.read_csv(EXP/'results/metrics/summary.csv')
deltas = pd.read_csv(EXP/'results/metrics/deltas.csv')
actual = json.loads((EXP/'results/metrics/experiment_summary.json').read_text(encoding='utf-8'))
assert not actual['test_used_for_selection']
"""
    for num,family,title in [('01','v3','V3 Binary'),('02','count','Count V2 Poisson')]:
        metrics_list=['F1','Precision','Recall','ROC_AUC','Average_Precision','macro_F1','Precision@5','Recall@5','NDCG@5'] if family=='v3' else ['MAE','RMSE','Mean_Poisson_Deviance','Precision@5','Recall@5','NDCG@5']
        intro=f'''# Weather Code: Numerical và Categorical — {title}

Notebook phân tích **kết quả đã chạy thật cho đủ 221 nhóm bệnh**, không huấn luyện lại khi mở notebook. Chạy từ đầu đến cuối bằng kernel cô lập của thí nghiệm. Các scripts audit/train/compare mới là nơi thực hiện pipeline; notebook đọc artifacts và kiểm tra tính nhất quán.

## Weather Code là gì?
Đây là mã trạng thái thời tiết gốc từ Open-Meteo, ví dụ 0, 61, 95. Thí nghiệm giữ nguyên các số này, không đổi sang mô tả hoặc gộp nhóm. Những mã có thật trong dữ liệu được liệt kê dưới đây.

Numerical cho cây chia theo ngưỡng số, ví dụ mã ≤ 3. Categorical cho LightGBM chia theo tập mã; mã 61 không được coi là cường độ cao hơn mã 3. Cột duy nhất thay xử lý là `weather_code_current`; 44 cột còn lại giữ nguyên. Mã ngày là mode của các giờ, hòa chọn mã nhỏ nhất; không có cột mã 3/7 ngày.

## Thiết kế đối chứng
Ba phiên bản được hiển thị: **model gốc**, **Numerical retrain đối chứng**, **Categorical mới**. Không đồng nhất model gốc với baseline vừa retrain. Cặp retrain dùng cùng dữ liệu, seed, tham số và quy trình early stopping, chỉ khác danh sách categorical và xử lý mã chưa biết. Khóa số vòng từng nhóm từ Validation rồi refit Train+Validation. Category mappings chỉ học từ Train. Không dùng Test để chọn cách xử lý.

V3 target là has-case H14, Count target là số lượt ghi nhận H14 D..D+13. Đây là hai phép so sánh riêng. V3 target gốc thiếu file local: dùng presence từ Count đã kiểm chứng daily reconstruction/parity và positive support toàn221; giới hạn này được ghi rõ trong báo cáo.
'''
        body=f"""display(pd.DataFrame([{{'split': k, **{{x:v[x] for x in ['rows','anchor_from','anchor_to','values','missing','unseen_from_train']}}}} for k,v in audit['weather_by_split'].items()]))
display(Image(filename=str(EXP/'results/figures/weather_code_splits.png')))
family = '{family}'
columns = {metrics_list!r}
display(summary[summary.family == family][['partition','variant',*columns]])
display(deltas[deltas.family == family])
display(Image(filename=str(EXP/'results/figures/{family}_comparison.png')))
display(actual['selection'][family])
display(actual['checks'][family])
"""
        ending='''## Cách đọc kết quả
- F1/Precision/Recall của Binary dùng threshold cố định 0,5, không tối ưu bằng Test; có micro và macro. AUC không xác định khi chỉ có một nhãn, AP không xác định khi không có dương: ghi trống, không thay bằng số giả.
- Count: MAE, RMSE, Poisson deviance càng thấp càng tốt; không so MAE giữa Binary và Count.
- Relevance ranking là count H14 > 0, cùng221 nhóm và query order. NDCG dùng gain binary ở V3 và gain số lượt tuyến tính ở Count, không dùng 2^count. Precision tính mọi query; Recall/NDCG bỏ query không có dương và báo số lượng.
- Delta = Categorical trừ baseline. Kết luận ưu tiên đã được khóa từ Validation; Test chỉ mô tả độ bền, không dùng để quay lại chọn cấu hình.
- Test là tập lịch sử đã xem từ trước, không phải holdout mới. Các cửa sổ H14 chồng lấn và query theo tuổi/giới cùng ngày phụ thuộc nhau; không dùng p-value độc lập hoặc tuyên bố ý nghĩa thống kê. Chỉ một seed. Không đủ cơ sở tự thay production.
'''
        detail=f"""detail = pd.read_csv(EXP/'results/metrics/per_disease.csv')
display(detail[(detail.family == '{family}') & (detail.partition == 'test')].head(18))
paired = pd.read_csv(EXP/'results/metrics/per_disease_deltas.csv')
display(paired[(paired.family == '{family}') & (paired.partition == 'test')].head(12))
assert len(detail[(detail.family == '{family}') & (detail.partition == 'test') & (detail.variant == 'categorical')]) == 221
"""
        notebook=nb.v4.new_notebook(cells=[nb.v4.new_markdown_cell(intro),nb.v4.new_code_cell(boot),nb.v4.new_code_cell(body),nb.v4.new_markdown_cell(ending),nb.v4.new_code_cell(detail)])
        notebook.metadata['kernelspec']={'display_name':'Weather Code Experiment (isolated)','language':'python','name':'weather-code-experiment'}
        nb.write(notebook,EXP/f'notebooks/{num}_{"v3_comparison" if family=="v3" else "count_v2_comparison"}.ipynb')
    notebook=nb.v4.new_notebook(cells=[nb.v4.new_markdown_cell('''# Tổng kết thí nghiệm Weather Code

Hai dòng Binary và Poisson có target và thang đo khác nhau: chỉ so Numerical/Categorical trong từng dòng. Bảng dưới được sinh từ kết quả thật, không nhập tay.
'''),nb.v4.new_code_cell(boot),nb.v4.new_code_cell("display(actual['selection'])\ndisplay(deltas[deltas.partition == 'test'])\ndisplay(Markdown((EXP/'results/REPORT.md').read_text(encoding='utf-8')))"),nb.v4.new_markdown_cell('''## Tái lập
Chạy audit → smoke → full training → compare → build analysis theo README. Scripts từ chối ghi đè model thử nghiệm đã hoàn tất. Notebook chỉ phân tích artifact đã có. Mọi model gốc được reference và hash kiểm tra; không copy hay thay model production.
''')])
    notebook.metadata['kernelspec']={'display_name':'Weather Code Experiment (isolated)','language':'python','name':'weather-code-experiment'}
    nb.write(notebook,EXP/'notebooks/03_summary.ipynb')
    print('Figures and three Vietnamese notebooks created from actual metrics',flush=True)

if __name__=='__main__':run()
