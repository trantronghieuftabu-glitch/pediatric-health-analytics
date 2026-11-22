"""Topic/document production workflows; legacy approvals are disconnected."""
from sqlalchemy import func,select,update
from app.reference_document_models import ReferenceDocumentState as State
from app.services.reference_document_service import ReferenceDocumentService
from test_topic_documents import db,configured,isolate_external_and_legacy_paths,harness,read,BASE
from test_reference_discovery import record,Source,Content,Approval
from test_trusted_references_public import read_guard


def test_pubmed_manual_preview_add_is_parent_visible_without_approval(db,monkeypatch):
    client,headers,_,topic_id,_=harness(db,monkeypatch,[record('PUBMED','123')])
    with client:
        response=client.post(f'{BASE}/{topic_id}/documents/search',headers=headers,json={'provider_ids':['PUBMED']})
        assert response.status_code==200
        candidate=response.json()['documents'][0]
        assert read(client)==[]
        assert client.post(f'{BASE}/{topic_id}/documents',headers=headers,json={'source_id':candidate['source_id']}).status_code==201
        assert read(client)[0]['provider_id']=='PUBMED'
        detail=client.get(f'{BASE}/{topic_id}',headers=headers).json()
        assert detail['documents'][0]['visible'] and 'curation' not in detail
        assert db.scalar(select(func.count()).select_from(Approval))==0


def test_who_document_added_then_hidden_and_shown_in_actual_parent_http(db,monkeypatch):
    client,headers,_,topic_id,_=harness(db,monkeypatch,[record()])
    with client:
        candidate=client.post(f'{BASE}/{topic_id}/documents/search',headers=headers,json={'provider_ids':['WHO']}).json()['documents'][0]
        response=client.post(f'{BASE}/{topic_id}/documents',headers=headers,json={'source_id':candidate['source_id']})
        assert response.status_code==201 and read(client)[0]['provider_id']=='WHO'
        path=f"{BASE}/{topic_id}/documents/{candidate['source_id']}"
        assert client.patch(path,headers=headers,json={'expected_version':1,'visible':False}).status_code==200
        assert read(client)==[]
        assert client.patch(path,headers=headers,json={'expected_version':2,'visible':True}).status_code==200
        assert read(client)[0]['source_id']==candidate['source_id']


def test_deleted_topic_preserves_source_snapshots_and_blocks_parent(db,monkeypatch):
    client,headers,service,topic_id,_=harness(db,monkeypatch,[record()])
    service.enqueue(topic_id);service.process_once()
    counts=lambda:[db.scalar(select(func.count()).select_from(t)) for t in (Source,Content,State)]
    before=counts()
    with client:
        assert read(client)
        assert client.delete(f'{BASE}/{topic_id}?expected_version=1',headers=headers).status_code==200
        assert read(client)==[] and not service.enqueue(topic_id)
    assert before==counts()


def test_detail_read_is_read_only_and_matches_current_parent_structural_gate(db,monkeypatch):
    _,_,service,topic_id,_=harness(db,monkeypatch,[record()])
    service.enqueue(topic_id);service.process_once()
    with read_guard(db):
        detail=service.topics.detail(topic_id)
        assert len(detail['parent_references'])==1 and detail['documents'][0]['visible']
    db.execute(update(Source).values(url='https://attacker.invalid/source'));db.commit()
    with read_guard(db):
        detail=service.topics.detail(topic_id)
        assert detail['documents'][0]['visible'] and detail['parent_references']==[]
