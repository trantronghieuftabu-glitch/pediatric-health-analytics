"""Topic/document production workflows; legacy approvals are disconnected."""
from sqlalchemy import func,select,update
from app.reference_document_models import ReferenceDocumentState as State
from app.services.reference_document_service import ReferenceDocumentService
from test_topic_documents import db,configured,isolate_external_and_legacy_paths,harness,read,BASE
from test_reference_discovery import record,Source,Content,Approval
from test_trusted_references_public import read_guard
from app.reference_discovery_schemas import ReferenceTopicCreate, ReferenceTopicUpdate
from app.services.bibliography_controls import change_global
from app.bibliography_schemas import BibliographyPauseUpdate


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


def test_topic_list_counts_and_filters_use_current_visibility_and_full_scope(db, monkeypatch):
    client, headers, service, topic_id, _ = harness(db, monkeypatch, [record()])
    service.enqueue(topic_id)
    service.process_once()
    empty = service.topics.create(ReferenceTopicCreate(
        disease_group_id="5", factor_type="WEATHER", factor_key="wind",
    ), 9990)
    archived = service.topics.create(ReferenceTopicCreate(
        disease_group_id="5", factor_type="WEATHER", factor_key="precipitation",
    ), 9990)
    service.topics.edit(archived["id"], ReferenceTopicUpdate(
        title="", note="", archived=True, expected_version=archived["version"],
    ), 9990)

    with client:
        def topics(**params):
            result = client.get(BASE, headers=headers, params=params)
            assert result.status_code == 200, result.text
            return result.json()

        page = topics(limit=1)
        row = page["items"][0]
        assert row["id"] == topic_id and row["title"] == "Demo topic"
        assert (row["documents_total"], row["documents_visible_to_parent"]) == (1, 1)
        assert page["summary"] == {"total": 2, "with_documents": 1, "without_documents": 1}
        without = topics(documents="without")["items"][0]
        assert without["id"] == empty["id"] and without["title"] == ""
        assert topics(documents="without", factor_key="wind")["total"] == 1
        assert topics(include_archived=True)["items"][-1]["archived"]

        source = db.scalar(select(State))
        db.execute(update(State).values(visible=False))
        db.commit()
        hidden = topics(documents="with")["items"][0]
        assert (hidden["documents_total"], hidden["documents_off"], hidden["documents_visible_to_parent"]) == (1, 1, 0)
        assert topics(documents="without")["total"] == 1
        db.execute(update(State).where(State.source_id == source.source_id).values(visible=True))
        db.commit()
        change_global(db, BibliographyPauseUpdate(paused=True, expected_version=0), 9990)
        paused = topics(documents="with")["items"][0]
        assert paused["bibliography_paused"]
        assert (paused["documents_total"], paused["documents_on"], paused["documents_visible_to_parent"]) == (1, 1, 0)
        assert read(client) == []
