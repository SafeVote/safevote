# Voting research library

Start with Adida’s 2008 Helios paper for cast-or-audit, then the Louvain deployment for homomorphic counting and trustees. Read the verifiability definitions and machine-checked privacy work before interpreting a successful tally check. Scantegrity II and STAR-Vote give two paper-based comparisons. ElectionGuard and Belenios supply written protocol specifications for a future offline verifier.

The two requested articles are saved as attributed static HTML with their complete bibliographies (22 and 46 entries respectively). The full-text collection below contains 44 PDFs and four HTML documents. Other citations, including books, news reports and the Backes et al. client-analysis conference paper, remain linked from the articles. The ACM copy of that paper could not be retrieved during collection. [Publication record](https://doi.org/10.1145/2851613.2851800)

[Source manifest](sources.json) records retrieval dates, original URLs, PDF page counts and SHA-256 digests of the local files. PDF bytes are preserved as downloaded. HTML snapshots retain article text and links, with website navigation and active content removed. Wikipedia snapshots carry contributor attribution, revision links and CC BY-SA notices. Other material retains its authors’ and publishers’ terms. [Helios source provenance](../third_party/README.md)

## Starting articles

| Local copy | Original |
| --- | --- |
| [Helios Voting — Wikipedia contributors](overview/Helios_Voting.html) | [Source](https://en.wikipedia.org/w/index.php?title=Helios_Voting&oldid=1388587641) |
| [End-to-end auditable voting — Wikipedia contributors](overview/End-to-end_auditable_voting.html) | [Source](https://en.wikipedia.org/w/index.php?title=End-to-end_auditable_voting&oldid=1386257820) |

## Helios design, deployment and usability

| Local copy | Original |
| --- | --- |
| [Adida (2008), Helios: Web-based Open-Audit Voting](helios/adida-2008.pdf) | [Source](https://www.usenix.org/legacy/event/sec08/tech/full_papers/adida/adida.pdf) |
| [Adida, de Marneffe, Pereira and Quisquater (2009), Electing a University President Using Open-Audit Voting](helios/louvain-2009.pdf) | [Source](https://www.usenix.org/legacy/event/evtwote09/tech/full_papers/adida-helios.pdf) |
| [Haber, Benaloh and Halevi (2010), The Helios e-Voting Demo for the IACR](helios/iacr-demo-2010.pdf) | [Source](https://iacr.org/elections/eVoting/heliosDemo.pdf) |
| [IACR 2010 Election Committee, Election Report](helios/iacr-election-report-2010.pdf) | [Source](https://iacr.org/elections/2010/IACR2010ElectionReport.pdf) |
| [Final Report of IACR Electronic Voting Committee](helios/committee-report-2010.html) | [Source](https://iacr.org/elections/eVoting/finalReportHelios_2010-09-27.html) |
| [IACR Election 2025 Update](helios/election-update-2025.html) | [Source](https://www.iacr.org/news/item/27138) |
| [Karayumak et al., Usability Analysis of Helios](helios/usability.pdf) | [Source](https://www.usenix.org/legacy/event/evtwote/tech/final_files/Karayumak7-27-11.pdf) |
| [Karayumak et al., User Study of the Improved Helios Voting System Interfaces](helios/improved-interfaces.pdf) | [Source](https://download.hrz.tu-darmstadt.de/media/FB20/Dekanat/Publikationen/SECUSO/UsabilityofNewHeliosInterfaces.pdf) |

## Cryptographic definitions and proofs

| Local copy | Original |
| --- | --- |
| [Cramer, Gennaro and Schoenmakers (1997), A Secure and Optimally Efficient Multi-Authority Election Scheme](protocols/multi-authority-1997.pdf) | [Source](https://crypto.ethz.ch/publications/files/CrGeSc97.pdf) |
| [Smyth, Ballot Secrecy: Security Definition, Sufficient Conditions, and Analysis of Helios](helios/ballot-secrecy.pdf) | [Source](https://publications.bensmyth.com/files/Smyth15-ballot-secrecy.pdf) |
| [Cortier and Smyth, Attacking and Fixing Helios: An Analysis of Ballot Secrecy](helios/cortier-smyth-ballot-secrecy.pdf) | [Source](https://members.loria.fr/VCortier/files/Papers/JCS2012-Ben.pdf) |
| [Smyth, Frink and Clarkson, Election Verifiability: Cryptographic Definitions and an Analysis of Helios, Helios-C, and JCJ](helios/election-verifiability.pdf) | [Source](https://publications.bensmyth.com/files/Smyth14-election-verifiability.pdf) |
| [Cortier et al., Machine-Checked Proofs of Privacy for Electronic Voting Protocols](helios/machine-checked-privacy.pdf) | [Source](https://www.ieee-security.org/TC/SP2017/papers/401.pdf) |
| [Cortier et al., Machine-checked Proofs for Electronic Voting: Privacy and Verifiability for Belenios](protocols/belenios-checked-proofs.pdf) | [Source](https://members.loria.fr/VCortier/files/Papers/CSF18-Belenios.pdf) |
| [de Marneffe, Pereira and Quisquater, Simulation-Based Analysis of E2E Voting Systems](protocols/simulation-based-e2e.pdf) | [Source](https://drops.dagstuhl.de/storage/16dagstuhl-seminar-proceedings/dsp-vol07311/DagSemProc.07311.8/DagSemProc.07311.8.pdf) |
| [Clark, Essex and Adams, On the Security of Ballot Receipts in E2E Voting Systems](protocols/ballot-receipts.pdf) | [Source](https://www.pulpspy.com/papers/2007_wote_receipts.pdf) |

## Verification, audits and voting software

Josh Benaloh’s Yale dissertation *Verifiable Secret-Ballot Elections* develops publicly checkable tallying while protecting individual votes under stated assumptions about the tellers and the cryptography. Microsoft Research dates the thesis to 1987. The linked PDF's title page bears December 1996. For the modern protocol, §2 of the ElectionGuard paper traces its design to Cohen–Fischer (1985) and Cramer–Gennaro–Schoenmakers (1997), a lineage shared with Helios 2.0 and Belenios. Use the versioned ElectionGuard design for implementation and proof obligations. [Thesis PDF](https://www.microsoft.com/en-us/research/wp-content/uploads/1987/01/thesis.pdf) · [Publication record](https://www.microsoft.com/en-us/research/publication/verifiable-secret-ballot-elections/) · [ElectionGuard paper](protocols/electionguard-2024.pdf) · [Design 2.1](protocols/electionguard-2.1.pdf)

| Local copy | Original |
| --- | --- |
| [Benaloh (2006), Simple Verifiable Elections](protocols/simple-verifiable-elections-2006.pdf) | [Source](https://www.usenix.org/legacy/event/evt06/tech/full_papers/benaloh/benaloh.pdf) |
| [Benaloh (2007), Ballot Casting Assurance via Voter-Initiated Poll Station Auditing](protocols/casting-assurance-2007.pdf) | [Source](https://www.usenix.org/legacy/event/evt07/tech/full_papers/benaloh/benaloh.pdf) |
| [Benaloh et al., End-to-end Verifiability](protocols/e2e-verifiability.pdf) | [Source](https://arxiv.org/pdf/1504.03778) |
| [Ali and Murray, An Overview of End-to-End Verifiable Voting Systems](protocols/e2e-overview.pdf) | [Source](https://arxiv.org/pdf/1605.08554) |
| [Jones, Some Problems with End-to-End Voting](protocols/e2e-paper.pdf) | [Source](https://homepage.cs.uiowa.edu/~jones/voting/E2E2009.pdf) |
| [Rivest (2015), Auditability and Verifiability of Elections (talk)](protocols/rivest-auditability.pdf) | [Source](https://people.csail.mit.edu/rivest/pubs/Riv15y.pdf) |
| [Karlof, Sastry and Wagner, Cryptographic Voting Protocols: A Systems Perspective](protocols/voting-systems-perspective.pdf) | [Source](https://people.eecs.berkeley.edu/~daw/papers/neffchaum-usenix05.pdf) |
| [Yee, Building Reliable Voting Machine Software](protocols/yee-voting-software.pdf) | [Source](https://www2.eecs.berkeley.edu/Pubs/TechRpts/2007/EECS-2007-167.pdf) |
| [Jones, Perspectives on Electronic Voting (From Power Outages to Paper Trails)](protocols/paper-trails.pdf) | [Source](https://homepage.cs.uiowa.edu/~jones/voting/IFES2007.pdf) |
| [Saltzer, Reed and Clark, End-to-End Arguments in System Design](protocols/end-to-end-arguments.pdf) | [Source](https://web.mit.edu/Saltzer/www/publications/endtoend/endtoend.pdf) |
| [U.S. Vote Foundation, The Future of Voting: End-to-End Verifiable Internet Voting Specification and Feasibility Assessment Study](protocols/future-of-voting.pdf) | [Source](https://usvotefoundation-drupal.s3.amazonaws.com/prod/E2EVIV_full_report.pdf) |

## Related systems and field experience

| Local copy | Original |
| --- | --- |
| [Essex et al., Punchscan in Practice: an E2E Election Case Study](protocols/punchscan.pdf) | [Source](https://www.pulpspy.com/papers/2007_wote_case.pdf) |
| [Carback et al. (2010), Scantegrity II Municipal Election at Takoma Park](protocols/scantegrity-takoma-park-2010.pdf) | [Source](https://www.usenix.org/legacy/event/sec10/tech/full_papers/Carback.pdf) |
| [Bell et al. (2013), STAR-Vote: A Secure, Transparent, Auditable, and Reliable Voting System](protocols/star-vote-2013.pdf) | [Source](https://www.usenix.org/system/files/conference/evtwote13/jets-0101-bell.pdf) |
| [Xia et al., Analysis, Improvement and Simplification of Prêt à Voter with Paillier Encryption](protocols/pret-a-voter.pdf) | [Source](https://www.usenix.org/legacy/event/evt08/tech/full_papers/xia/xia.pdf) |
| [Rivest and Smith, Three Voting Protocols: ThreeBallot, VAV, and Twin](protocols/three-voting-protocols.pdf) | [Source](https://www.usenix.org/legacy/event/evt07/tech/full_papers/rivest/rivest.pdf) |
| [ElectionGuard Design Specification 2.1](protocols/electionguard-2.1.pdf) | [Source](https://github.com/microsoft/electionguard/releases/download/v2.1/EG_Spec_2_1.pdf) |
| [Benaloh et al. (2024), ElectionGuard: a Cryptographic Toolkit to Enable Verifiable Elections](protocols/electionguard-2024.pdf) | [Source](https://www.usenix.org/system/files/usenixsecurity24-benaloh.pdf) |
| [Glondu, Belenios Specification 3.0](protocols/belenios.pdf) | [Source](https://www.belenios.org/specification.pdf) |
| [Hao et al., Every Vote Counts: Ensuring Integrity in Large-Scale Electronic Voting](protocols/dre-i.pdf) | [Source](https://www.usenix.org/system/files/jets/issues/0203/overview/jets-0203-hao.pdf) |
| [Shahandashti and Hao, DRE-ip: A Verifiable E-Voting Scheme without Tallying Authorities](protocols/dre-ip.pdf) | [Source](https://eprints.whiterose.ac.uk/id/eprint/117997/1/DRE_ip.pdf) |
| [Hao et al., End-to-End Verifiable E-Voting Trial for Polling Station Voting](protocols/dre-polling-station.pdf) | [Source](https://eprints.whiterose.ac.uk/id/eprint/161641/8/End_to_end_Verifiable_E_voting_Trial_for_Polling_Station_Voting.pdf) |
| [Eldridge, A Trustworthy Electronic Voting System for Australian Federal Elections](protocols/australian-federal-elections.pdf) | [Source](https://arxiv.org/pdf/1805.02202) |

## Remote revoting and public bulletin boards

| Local copy | Design question | Original |
| --- | --- | --- |
| [Lueks, Querejeta-Azurmendi and Troncoso (2020), VoteAgain](protocols/voteagain-2020.pdf) | How can observers verify filtering while the public record conceals whether a voter replaced a ballot? | [USENIX](https://www.usenix.org/conference/usenixsecurity20/presentation/lueks) |
| [Culnane and Schneider (2014), A Peered Bulletin Board for Robust Use in Verifiable Voting Systems](protocols/peered-bulletin-board.pdf) | What can independent peers attest about a shared record? | [Author preprint](https://arxiv.org/abs/1401.4151) |
| [Kiayias et al. (2018), On the Security Properties of e-Voting Bulletin Boards](protocols/bulletin-board-properties.pdf) | Which guarantees cover both preservation of entries and evidence when a posting fails? | [Edinburgh Research Explorer](https://www.research.ed.ac.uk/en/publications/on-the-security-properties-of-e-voting-bulletin-boards/) |
| [McCorry, Shahandashti and Hao (2017), A Smart Contract for Boardroom Voting with Maximum Voter Privacy](protocols/open-vote-network.pdf) | Which voting rules did the Open Vote Network enforce on Ethereum for a boardroom election? | [Authors’ paper](https://eprint.iacr.org/2017/110) |

The Estonian IVXV specification describes independent registration and reconciliation. The Electis project describes an ElectionGuard deployment with a public chain pointing to its record archive. SafeVote’s comparison applies those precedents to an election in which a voter can cast and verify entirely from home. [IVXV v1.8.0, §§2.1 and 5.1](https://www.valimised.ee/sites/default/files/2023-02/IVXV-protocols.pdf) · [Electis](https://www.electis.app/static/landing/index.html) · [SafeVote design questions](../docs/publication-evidence.md)

## US and European guidance

| Local copy | Original |
| --- | --- |
| [U.S. Election Assistance Commission, Voluntary Voting System Guidelines 2.0](standards/eac-vvsg-2.0.pdf) | [Source](https://www.eac.gov/sites/default/files/document_library/files/Voluntary_Voting_System_Guidelines_Version_2_0.pdf) |
| [European Commission services, Compendium of e-voting and other ICT practices (non-paper)](standards/ec-compendium.pdf) | [Source](https://commission.europa.eu/system/files/2023-12/compendium.pdf) |
| [Council of Europe, Elections, Digital Technologies, Human Rights (includes CM/Rec(2017)5)](standards/coe-digital-elections.pdf) | [Source](https://www.echr.coe.int/documents/d/echr/COE-2020-Elections_Digital_technologies_and_HR) |
