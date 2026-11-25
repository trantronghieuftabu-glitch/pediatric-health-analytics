import { useEffect, useState } from 'react';
import { getParentDiseaseReferences, type ParentDiseaseReference } from '@/lib/parentDiseaseReferences';
import { safeTrustedReferenceUrl } from '../weather-ai/trustedReferences';

export function ParentGeneralReferences({ groupId }: { groupId: string }) {
  const [links, setLinks] = useState<ParentDiseaseReference[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    getParentDiseaseReferences(groupId, controller.signal).then((rows) => {
      if (!controller.signal.aborted) setLinks(rows.filter((row) => row.disease_group_id === groupId && typeof row.url === 'string'));
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [groupId]);

  const safeLinks = (links ?? []).flatMap((row) => {
    const url = safeTrustedReferenceUrl(row.url);
    return url ? [{ ...row, url }] : [];
  });
  return <section className="modern-explanation-source parent-general-references">
    <h3>Tài liệu tham khảo chung về nhóm bệnh</h3>
    {safeLinks.length > 0 ? <ul>
      {safeLinks.map((row) => <li key={row.id}>
        <a href={row.url} target="_blank" rel="noopener noreferrer">{row.title}</a>
        <p>{row.organization}</p>
        {row.description && <p>{row.description}</p>}
      </li>)}
    </ul> : <p role="status">{failed ? 'Chưa tải được tài liệu tham khảo chung.' : links
      ? 'Chưa có tài liệu tham khảo chung cho nhóm bệnh này.' : 'Đang tải tài liệu tham khảo chung…'}</p>}
  </section>;
}
