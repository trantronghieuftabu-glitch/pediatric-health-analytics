import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../../App';
import { I18nProvider } from '@/lib/i18n';
import type { DiseaseKnowledgeRow } from '@/lib/api';
import { parentCountFixture } from '@/test/parentCountFixtures';

const knowledgePath = '/api/public/disease-knowledge?symptom_scope=true';
const fetchMock = vi.fn();

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

function open(path = '/phu-huynh/trieu-chung') {
  window.history.replaceState(null, '', path);
  return render(<I18nProvider><App /></I18nProvider>);
}

function search(query: string) {
  fireEvent.change(screen.getByRole('searchbox', { name: 'Triệu chứng của trẻ' }), { target: { value: query } });
  fireEvent.click(screen.getByRole('button', { name: 'Tra cứu' }));
}

function row(id: number, name: string, fields: Partial<DiseaseKnowledgeRow> = {}): DiseaseKnowledgeRow {
  return { id, disease_group: name, title: name, report_group_code: 'J00', ...fields };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

it('opens Home and sends each navigation link to its public page', async () => {
  const view = open('/phu-huynh');
  await screen.findByRole('heading', { name: 'Chủ động theo dõi sức khỏe của con mỗi ngày' });
  expect(screen.getByRole('img', { name: /mẹ và con/ })).toBeVisible();
  expect(screen.getByRole('img', { name: /vi sinh vật/ })).toBeVisible();
  expect(screen.getByRole('img', { name: /gấu bông/i })).toBeVisible();
  const homeNav = within(screen.getByRole('navigation', { name: 'Phụ huynh' }));
  expect(homeNav.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
  const forecastHref = homeNav.getByRole('link', { name: 'Dự báo' }).getAttribute('href')!;
  const symptomsHref = homeNav.getByRole('link', { name: 'Triệu chứng' }).getAttribute('href')!;
  expect(screen.getByRole('link', { name: 'Xem dự báo ngay' })).toHaveAttribute('href', forecastHref);
  expect(screen.getByRole('link', { name: 'Tra cứu triệu chứng' })).toHaveAttribute('href', symptomsHref);
  const footer = within(screen.getByRole('contentinfo'));
  expect(footer.getByRole('link', { name: 'Dự báo' })).toHaveAttribute('href', forecastHref);
  expect(footer.getByRole('link', { name: 'Triệu chứng' })).toHaveAttribute('href', symptomsHref);
  expect(fetchMock).not.toHaveBeenCalled();
  view.unmount();

  fetchMock.mockImplementation(async (url: string) => json(url === '/api/public/weather-options'
    ? { age_groups: ['1-5 tuổi'], genders: ['Nam', 'Nữ'] } : []));
  const forecast = open(forecastHref);
  await screen.findByTestId('parent-modern');
  expect(screen.queryByLabelText('Số nhóm muốn xem')).not.toBeInTheDocument();
  expect(within(screen.getByRole('navigation', { name: 'Phụ huynh' })).getByRole('link', { name: 'Dự báo' })).toHaveAttribute('aria-current', 'page');
  await waitFor(() => expect(fetchMock.mock.calls.map(([url]) => url)).toContain('/api/public/weather-options'));
  forecast.unmount();

  open(symptomsHref);
  await screen.findByRole('heading', { name: 'Tra cứu triệu chứng' });
  expect(within(screen.getByRole('navigation', { name: 'Phụ huynh' })).getByRole('link', { name: 'Triệu chứng' })).toHaveAttribute('aria-current', 'page');
});

it.each([
  ['Trung bình hôm nay / 3 ngày / 7 ngày: 28.8 / 27.4 / 26.2 °C', '28.8°C'],
  ['28.0 °C · trung bình hôm nay', '28.0°C'],
  ['Trung bình hôm nay / 3 ngày / 7 ngày: — / 27.4 / 26.2 °C', '—'],
])('shows only today’s weather from %s', async (temperature, expected) => {
  const response = parentCountFixture();
  const factors = response.results[0].explanation.factors;
  factors.find((factor) => factor.factor_id === 'temperature')!.display_value = temperature;
  factors.find((factor) => factor.factor_id === 'humidity')!.display_value =
    'Trung bình hôm nay / 3 ngày / 7 ngày: 77.5 / 81.2 / 90.0 %';
  const data: Record<string, unknown> = {
    '/api/areas/provinces': [{ code: '79', name: 'TP. Hồ Chí Minh', latitude: 10.8, longitude: 106.6 }],
    '/api/public/weather-options': { age_groups: [response.age_group], genders: [response.gender] },
    '/api/public/parent-count-v2': response,
  };
  fetchMock.mockImplementation(async (url: string) => json(data[url] ?? []));
  open('/phu-huynh/du-bao');
  const region = await screen.findByRole('region', { name: 'Thời tiết hôm nay' });
  const weather = within(region);
  expect(weather.getByText('Chưa chọn')).toBeVisible();
  expect(weather.getAllByText('—')).toHaveLength(2);

  fireEvent.click(screen.getByTestId('province-combobox-trigger'));
  fireEvent.click(await screen.findByRole('button', { name: 'TP. Hồ Chí Minh' }));
  expect(weather.getByText('TP. Hồ Chí Minh')).toBeVisible();
  fireEvent.click(screen.getByTestId('parent-predict-submit'));
  expect(await weather.findByText('77.5%')).toBeVisible();
  expect(weather.getByText(expected)).toBeVisible();
  expect(region).not.toHaveTextContent(/3 ngày|7 ngày|27\.4|26\.2|81\.2|90\.0/);
});

it('ranks whole-word matches across both fields and keeps query text out of requests and storage', async () => {
  const symptoms = 'Ho, sốt. Có thể kèm mệt mỏi và sổ mũi.';
  const warning = 'Đau ngực hoặc khó thở. Trẻ có thể bú kém hơn.';
  fetchMock.mockResolvedValueOnce(json([
    row(1, 'Có một dấu hiệu', { warning_signs: 'Khó thở.' }),
    row(2, 'Khớp hai từ khóa', { symptoms, warning_signs: warning, prevention: 'Nội dung phòng bệnh từ fixture.' }),
    row(3, 'Có một triệu chứng', { symptoms: 'Ho kéo dài.' }),
    row(4, 'Không liên quan', { symptoms: 'Hoa mắt. Sốt cao.', prevention: 'Ho và khó thở.' }),
  ]));
  const write = vi.spyOn(Storage.prototype, 'setItem');
  try {
    open();
    await screen.findByRole('searchbox');
    await waitFor(() => expect(screen.queryByText(/Đang tải nội dung/)).not.toBeInTheDocument());
    search('HO, KHO THO, Ho');
    const articles = screen.getAllByRole('article');
    expect(articles).toHaveLength(3);
    expect(articles[0]).toHaveTextContent('Khớp hai từ khóa');
    const first = within(articles[0]);
    expect(articles[0]).toHaveTextContent('Từ khóa khớp: HO, KHO THO');
    expect(first.getByText('Ho, sốt…')).toBeVisible();
    expect(first.getByText('Cần đi khám nếu')).toBeVisible();
    expect(first.getByText('Đau ngực hoặc khó thở…')).toBeVisible();
    for (const text of [symptoms, warning, 'Nội dung phòng bệnh từ fixture.']) {
      expect(first.getByText(text)).not.toBeVisible();
    }
    fireEvent.click(first.getByText('Xem chi tiết'));
    expect(first.getByText(symptoms)).toBeVisible();
    expect(first.getByText(warning)).toBeVisible();
    expect(first.getByText('Nội dung phòng bệnh từ fixture.')).toBeVisible();
    fireEvent.click(first.getByText('Thu gọn', { selector: 'summary span' }));
    expect(first.getByText(symptoms)).not.toBeVisible();
    expect(articles[1]).not.toHaveTextContent('Khớp với dấu hiệu cần đi khám');
    expect(articles[2]).toHaveTextContent('Khớp với dấu hiệu cần đi khám');
    expect(screen.getByText(/Thông tin tham khảo/)).toBeVisible();
    search('sốt cao');
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByRole('article')).toHaveTextContent('Không liên quan');
    search('dau nguc');
    expect(screen.getByText(/Từ khóa khớp: dau nguc/)).toBeVisible();
    fireEvent.click(screen.getAllByText('Xem chi tiết', { selector: 'summary span' })[0]);
    expect(screen.getByText('Khớp ở mục này: dau nguc')).toBeVisible();
    search('zxq123');
    expect(screen.getByRole('status')).toHaveTextContent('Chưa tìm thấy hướng dẫn phù hợp');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(knowledgePath, expect.not.objectContaining({ body: expect.anything() }));
    expect(write).not.toHaveBeenCalled();
    expect(window.location.search).toBe('');
  } finally {
    write.mockRestore();
  }
});

it('previews shared warnings separately from ranked guidance and excludes administrative codes', async () => {
  const shared = 'Cấp cứu nếu trẻ khó thở hoặc có dấu hiệu tím tái ở môi, lưỡi, đầu ngón tay, đầu ngón chân, kèm li bì hoặc rất khó đánh thức trẻ.';
  fetchMock.mockResolvedValueOnce(json([
    row(1, 'Lý do tiếp xúc y tế', { report_group_code: 'Z00-Z01', symptoms: 'Khó thở.' }),
    row(2, 'Nhóm có triệu chứng trực tiếp', { symptoms: 'Khó thở.', warning_signs: shared }),
    row(3, 'Chỉ có cảnh báo chung A', { warning_signs: shared }),
    row(4, 'Chỉ có cảnh báo chung B', { warning_signs: shared }),
    row(5, 'Có dấu hiệu riêng', { warning_signs: 'Khám nếu khó thở khi bú.' }),
  ]));
  open();
  await screen.findByRole('searchbox');
  await waitFor(() => expect(screen.queryByText(/Đang tải nội dung/)).not.toBeInTheDocument());
  search('kho tho');
  const alerts = within(screen.getByRole('region', { name: 'Cảnh báo chung' }));
  expect(alerts.getByText(/^Cấp cứu nếu trẻ khó thở.*…$/)).toBeVisible();
  expect(alerts.getByText(shared)).not.toBeVisible();
  fireEvent.click(alerts.getByText('Xem thêm cảnh báo'));
  expect(alerts.getByText(shared)).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Nội dung hướng dẫn liên quan' })).toBeVisible();
  const results = screen.getAllByRole('article');
  expect(results).toHaveLength(2);
  expect(results[0]).toHaveTextContent('Nhóm có triệu chứng trực tiếp');
  expect(results[0]).not.toHaveTextContent('Khớp với dấu hiệu cần đi khám');
  expect(results[1]).toHaveTextContent('Có dấu hiệu riêng');
  expect(results[1]).toHaveTextContent('Khớp với dấu hiệu cần đi khám');
  search('không khó thở');
  expect(screen.queryAllByRole('article')).toHaveLength(0);
  expect(screen.getByRole('status')).toHaveTextContent('Đã bỏ qua phần diễn đạt phủ định');
});

it('shows three results at a time, then resets the limit on search', async () => {
  fetchMock.mockResolvedValueOnce(json(Array.from({ length: 7 }, (_, index) =>
    row(index + 1, `Nhóm ${index + 1}`, { symptoms: 'Ho và sốt' }))));
  open();
  await screen.findByRole('searchbox');
  await waitFor(() => expect(screen.queryByText(/Đang tải nội dung/)).not.toBeInTheDocument());
  search('ho');
  expect(screen.getAllByRole('article')).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: 'Xem thêm 3 kết quả' }));
  expect(screen.getAllByRole('article')).toHaveLength(6);
  fireEvent.click(screen.getByRole('button', { name: 'Xem thêm 1 kết quả' }));
  expect(screen.getAllByRole('article')).toHaveLength(7);
  search('sot');
  expect(screen.getAllByRole('article')).toHaveLength(3);
});

it('reports an API failure, retries, and distinguishes an empty guidance catalog', async () => {
  fetchMock.mockResolvedValueOnce(json({}, 503)).mockResolvedValueOnce(json([]));
  open();
  expect(await screen.findByRole('alert')).toHaveTextContent('Không tải được nội dung hướng dẫn');
  expect(screen.getByRole('button', { name: 'Tra cứu' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Tải lại' }));
  expect(await screen.findByText('Chưa có nội dung hướng dẫn để tra cứu triệu chứng.')).toBeVisible();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
